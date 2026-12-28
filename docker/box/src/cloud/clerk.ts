import * as z from 'zod';
import { ClerkSignInToken, type ClerkUser, ClerkUserList, decode, WithId } from '../shared/contracts.ts';
import { boxOfTestUser, boxOrigin, SEED_EMAIL, testUserEmail } from '../shared/names.ts';
import type { HostEnv } from './env.ts';

// A user the cleanup may delete: a box's test user, one of TesterArmy's sign-ups, or one on a Clerk test address.
export interface ThrowawayUser {
  readonly id: string;
  readonly emails: ReadonlyArray<string>;
  // The box of `user create`; null for the other two, which belong to none.
  readonly box: string | null;
  readonly createdAt: number;
  readonly lastUsedAt: number;
  // How long it stays after its last use; null while only its box counts.
  readonly keepMs: number | null;
}

export type TestUser = ThrowawayUser & { readonly box: string };

export interface ClerkUserbase {
  // Everyone in the instance, people and the seed user too: Clerk's limit counts them all.
  readonly total: number;
  // Oldest first.
  readonly throwaway: ReadonlyArray<ThrowawayUser>;
}

const HOUR_MS = 60 * 60_000;
// TesterArmy's sign-up tests make a new user on this domain every run and delete it at the end; one that's an hour
// old is a failed run's leftover.
const SIGN_UP_DOMAIN = '@qa.box.novu-staging.co';
// Clerk sends no email to these addresses, so only tests use them.
const CLERK_TEST = /\+clerk_test@/;
const CLERK_TEST_KEEP_MS = 7 * 24 * HOUR_MS;

class ClerkError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function clerk<T>(env: HostEnv, path: string, schema: z.ZodType<T>, init: RequestInit = {}): Promise<T> {
  if (!env.CLERK_SECRET_KEY) throw new Error('the host has no CLERK_SECRET_KEY');
  const what = `Clerk ${init.method ?? 'GET'} ${path.split('?')[0]}`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`https://api.clerk.com/v1${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${env.CLERK_SECRET_KEY}`, 'Content-Type': 'application/json' },
    });
    const body = await response.text();
    if (response.ok) return decode(schema, body, what);
    // A development instance takes 100 requests per 10 s, which a big cleanup can reach.
    if (response.status !== 429 || attempt === 3)
      throw new ClerkError(`${what} -> ${response.status}: ${body.slice(0, 300)}`, response.status);
    const seconds = Number(response.headers.get('Retry-After')) || 10;
    await new Promise((resolve) => setTimeout(resolve, Math.min(seconds, 15) * 1000));
  }
}

// Every address must be a throwaway one, so nobody's own account is ever deleted.
function throwawayOf(user: ClerkUser): ThrowawayUser | null {
  const emails = user.email_addresses.map((address) => address.email_address);
  const [first, ...more] = emails;
  if (!first) return null;
  const box = more.length ? null : boxOfTestUser(first);
  const isSignUp = emails.every((email) => email.endsWith(SIGN_UP_DOMAIN));
  if (!box && !isSignUp && !emails.every((email) => CLERK_TEST.test(email))) return null;

  return {
    id: user.id,
    emails,
    box,
    createdAt: user.created_at,
    lastUsedAt: Math.max(user.created_at, user.last_sign_in_at ?? 0, user.last_active_at ?? 0),
    keepMs: box ? null : isSignUp ? HOUR_MS : CLERK_TEST_KEEP_MS,
  };
}

export async function clerkUsers(env: HostEnv): Promise<ClerkUserbase> {
  const users = await clerk(env, '/users?limit=500&order_by=%2Bcreated_at', ClerkUserList);

  return { total: users.length, throwaway: users.flatMap((user) => throwawayOf(user) ?? []) };
}

export const isTestUser = (user: ThrowawayUser): user is TestUser => user.box !== null;

export async function testUsers(env: HostEnv): Promise<Array<TestUser>> {
  return (await clerkUsers(env)).throwaway.filter(isTestUser);
}

// The alphabet must have at most 64 characters: each byte is masked to 6 bits and rejected past its end.
function random(alphabet: string, length: number): string {
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      const index = byte & 63;
      if (index < alphabet.length && out.length < length) out += alphabet[index];
    }
  }

  return out;
}

export async function createTestUser(env: HostEnv, box: string): Promise<{ email: string; password: string }> {
  const email = testUserEmail(box, random('abcdefghijklmnopqrstuvwxyz0123456789', 6));
  const password = random('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 32);
  await clerk(env, '/users', WithId, {
    method: 'POST',
    body: JSON.stringify({
      email_address: [email],
      password,
      first_name: 'Agent',
      last_name: box,
      skip_password_checks: true,
      skip_legal_checks: true,
    }),
  });

  return { email, password };
}

// A link that signs in as the seed user once, within 10 minutes, so its password never reaches agents: one pasted
// into a PR is already spent or expired.
export async function seedSignInUrl(env: HostEnv, box: string): Promise<string> {
  const [user] = await clerk(env, `/users?email_address=${encodeURIComponent(SEED_EMAIL)}`, ClerkUserList);
  if (!user) throw new Error(`Clerk has no ${SEED_EMAIL}; a bake creates it`);
  const { token } = await clerk(env, '/sign_in_tokens', ClerkSignInToken, {
    method: 'POST',
    body: JSON.stringify({ user_id: user.id, expires_in_seconds: 600 }),
  });

  return `${boxOrigin(box)}/auth/sign-in?__clerk_ticket=${token}`;
}

const Memberships = z.object({
  data: z.array(z.object({ organization: z.object({ id: z.string(), members_count: z.number() }) })),
});

// With the organizations it's the only member of. Two cleanups can overlap, so one that's gone already is fine.
export async function deleteThrowaway(env: HostEnv, user: ThrowawayUser): Promise<void> {
  const { data: memberships } = await clerk(env, `/users/${user.id}/organization_memberships`, Memberships).catch(
    unlessGone({ data: [] })
  );
  for (const { organization } of memberships)
    if (organization.members_count === 1)
      await clerk(env, `/organizations/${organization.id}`, z.unknown(), { method: 'DELETE' }).catch(unlessGone(null));
  await clerk(env, `/users/${user.id}`, z.unknown(), { method: 'DELETE' }).catch(unlessGone(null));
}

function unlessGone<T>(instead: T): (error: unknown) => T {
  return (error) => {
    if (error instanceof ClerkError && error.status === 404) return instead;
    throw error;
  };
}

export async function deleteBoxUsers(env: HostEnv, box: string): Promise<Array<string>> {
  const users = (await testUsers(env)).filter((user) => user.box === box);
  for (const user of users) await deleteThrowaway(env, user);

  return emailsOf(users);
}

export function emailsOf(users: ReadonlyArray<ThrowawayUser>): Array<string> {
  return users.flatMap((user) => user.emails);
}

// Always the expired: test users of a box that's gone, and others unused for as long as they're kept. Then, while
// the instance still holds `limit` users or more, those unused the longest, but none used within the hour: a test may
// be running as it.
export function toPrune(
  { total, throwaway }: ClerkUserbase,
  live: ReadonlyArray<string>,
  limit: number,
  now = Date.now()
): Array<ThrowawayUser> {
  const isExpired = (user: ThrowawayUser) =>
    user.box === null ? now - user.lastUsedAt > (user.keepMs ?? Infinity) : !live.includes(user.box);
  const expired = throwaway.filter(isExpired);
  const excess = total - expired.length - limit + 1;
  if (excess <= 0) return expired;
  const idlest = throwaway
    .filter((user) => !isExpired(user) && now - user.lastUsedAt > HOUR_MS)
    .sort((a, b) => a.lastUsedAt - b.lastUsedAt)
    .slice(0, excess);

  return [...expired, ...idlest];
}
