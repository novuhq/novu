import { authorize } from '../shared/auth.ts';
import { messageOf } from '../shared/errors.ts';
import { boxOfTestUser, CLERK_USERS_LIMIT, SEED_EMAIL } from '../shared/names.ts';
import { liveBoxes } from './boxes.ts';
import {
  clerkUsers,
  createTestUser,
  deleteThrowaway,
  emailsOf,
  isTestUser,
  seedSignInUrl,
  testUsers,
  toPrune,
} from './clerk.ts';
import type { HostEnv } from './env.ts';
import { json, text } from './life.ts';

export async function users(request: Request, env: HostEnv, url: URL): Promise<Response> {
  try {
    return await route(request, env, url);
  } catch (error) {
    return text(`${messageOf(error)}\n`, 500);
  }
}

async function route(request: Request, env: HostEnv, url: URL): Promise<Response> {
  if (!(await authorize(request, env))) return text("needs the same Authorization as a box's /__box/*\n", 401);
  const name = decodeURIComponent(url.pathname.slice('/__box/users/'.length));
  if (request.method === 'GET' && !name) return list(env, Number(url.searchParams.get('limit') ?? CLERK_USERS_LIMIT));
  if (request.method === 'POST' && name.endsWith('/seed')) return seed(env, name.slice(0, -'/seed'.length));
  if (request.method === 'POST' && name) return create(env, name);
  if (request.method === 'DELETE' && !name) return json(await pruneUsers(env));
  if (request.method === 'DELETE') return remove(env, name);

  return text('not found\n', 404);
}

async function list(env: HostEnv, limit: number): Promise<Response> {
  const [all, live] = await Promise.all([clerkUsers(env), liveBoxes(env)]);

  return json({
    total: all.total,
    users: all.throwaway.filter(isTestUser).map(({ emails: [email], box, createdAt }) => ({
      email,
      box,
      createdAt: new Date(createdAt).toISOString(),
      live: live.includes(box),
    })),
    prune: emailsOf(toPrune(all, live, limit)),
  });
}

// Before every create and TesterArmy start, and nightly. Returns what it deleted, and how many users are left.
export async function pruneUsers(env: HostEnv): Promise<{ pruned: Array<string>; total: number }> {
  const [all, live] = await Promise.all([clerkUsers(env), liveBoxes(env)]);
  const users = toPrune(all, live, CLERK_USERS_LIMIT);
  for (const user of users) await deleteThrowaway(env, user);
  const pruned = emailsOf(users);
  // Counted again: other boxes and sign-ups may have added users meanwhile.
  const total = users.length ? (await clerkUsers(env)).total : all.total;
  if (pruned.length) console.log(`deleted throwaway Clerk users: ${pruned.join(', ')}`);
  if (total >= CLERK_USERS_LIMIT)
    console.log(`WARN: ${total} Clerk users are left, and the cleanup may delete no more`);

  return { pruned, total };
}

async function create(env: HostEnv, box: string): Promise<Response> {
  const live = await liveBoxes(env);
  if (!live.includes(box)) return text(`no box ${box}: \`box up --box ${box}\` first\n`, 404);
  const { pruned } = await pruneUsers(env);
  const created = await createTestUser(env, box);

  return json({ ...created, pruned });
}

async function seed(env: HostEnv, box: string): Promise<Response> {
  if (!(await liveBoxes(env)).includes(box)) return text(`no box ${box}: \`box up --box ${box}\` first\n`, 404);

  return json({ email: SEED_EMAIL, url: await seedSignInUrl(env, box) });
}

async function remove(env: HostEnv, email: string): Promise<Response> {
  if (!boxOfTestUser(email)) return text(`not a test user: ${email} (agent+<box>.<id>@novu.co)\n`, 400);
  const user = (await testUsers(env)).find(({ emails }) => emails.includes(email));
  if (!user) return text(`no test user ${email}\n`, 404);
  await deleteThrowaway(env, user);

  return json({ deleted: email });
}
