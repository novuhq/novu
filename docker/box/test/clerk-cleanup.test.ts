import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import type { HostEnv } from '../src/cloud/env.ts';
import { pruneUsers, users } from '../src/cloud/users.ts';

// The cleanup deletes accounts in a Clerk instance everyone shares, so these run it against a fake Clerk.

const NOW = Date.parse('2026-01-31T12:00:00Z');
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const TOKEN = 'test-token';

interface FakeUser {
  readonly id: string;
  readonly created_at: number;
  readonly last_sign_in_at: number | null;
  readonly last_active_at: number | null;
  readonly email_addresses: ReadonlyArray<{ readonly email_address: string }>;
}

let accounts: Array<FakeUser> = [];
let organizations: Record<string, ReadonlyArray<{ readonly id: string; readonly members_count: number }>> = {};
let deletedOrganizations: Array<string> = [];
let rateLimited = 0;
let onDelete: () => void = () => {};

function user(id: string, emails: ReadonlyArray<string>, idleMs = 0, createdMs = idleMs): FakeUser {
  return {
    id,
    created_at: NOW - createdMs,
    last_sign_in_at: idleMs === createdMs ? null : NOW - idleMs,
    last_active_at: null,
    email_addresses: emails.map((email_address) => ({ email_address })),
  };
}

const people = (count: number) =>
  Array.from({ length: count }, (_, index) => user(`person-${index}`, [`person${index}@novu.co`], 300 * DAY));
const boxUser = (id: string, idleMs: number) => user(id, [`agent+alive.${id.padEnd(6, '0')}@novu.co`], idleMs);
const ids = () => accounts.map(({ id }) => id).sort();

function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

async function fakeClerk(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const { hostname, pathname } = new URL(String(input));
  assert.equal(hostname, 'api.clerk.com');
  const method = init?.method ?? 'GET';
  const [, , resource, id = '', nested] = pathname.split('/');
  if (method === 'GET' && resource === 'users' && !id) return reply(accounts);
  if (method === 'GET' && nested === 'organization_memberships')
    return reply({ data: (organizations[id] ?? []).map((organization) => ({ organization })) });
  if (method === 'DELETE' && rateLimited-- > 0) return reply({}, 429, { 'Retry-After': '0.001' });
  if (method === 'DELETE' && resource === 'organizations') {
    deletedOrganizations.push(id);

    return reply({});
  }
  if (method === 'DELETE' && resource === 'users') {
    const isKnown = accounts.some((account) => account.id === id);
    accounts = accounts.filter((account) => account.id !== id);
    onDelete();

    return reply({}, isKnown ? 200 : 404);
  }
  throw new Error(`unexpected ${method} ${pathname}`);
}

const env = {
  CLERK_SECRET_KEY: 'fake',
  CURSOR_BOX_TOKEN: TOKEN,
  REGISTRY: { idFromName: () => 'registry', get: () => ({ list: async () => ['alive'] }) },
} as unknown as HostEnv;

beforeEach(() => {
  mock.restoreAll();
  mock.method(Date, 'now', () => NOW);
  mock.method(globalThis, 'fetch', fakeClerk);
  mock.method(console, 'log', () => {});
  accounts = [];
  organizations = {};
  deletedOrganizations = [];
  rateLimited = 0;
  onDelete = () => {};
});

test("never deletes the seed user or a person's own account, however full the instance is", async () => {
  accounts = [
    ...people(90),
    user('seed', ['agent@novu.co'], 300 * DAY),
    user('alias', ['person+box@novu.co'], 300 * DAY),
    user('mixed-test', ['person@novu.co', 'person+clerk_test@novu.co'], 300 * DAY),
    user('mixed-sign-up', ['a@qa.box.novu-staging.co', 'person@novu.co'], 300 * DAY),
    user('mixed-box', ['agent+gone.aaaaaa@novu.co', 'person@novu.co'], 300 * DAY),
    user('lookalike', ['a@qa.box.novu-staging.co.example.com'], 300 * DAY),
    user('no-address', [], 300 * DAY),
  ];
  const before = ids();

  assert.deepEqual(await pruneUsers(env), { pruned: [], total: 97 });
  assert.deepEqual(ids(), before);
});

test("deletes a box's test users once the box is gone", async () => {
  accounts = [user('gone', ['agent+gone.aaaaaa@novu.co']), boxUser('alive', 300 * DAY)];

  await pruneUsers(env);
  assert.deepEqual(ids(), ['alive']);
});

test('deletes sign-ups unused for over an hour, with two addresses too', async () => {
  accounts = [
    user('at-cutoff', ['a@qa.box.novu-staging.co'], HOUR),
    user('past-cutoff', ['b@qa.box.novu-staging.co'], HOUR + 1),
    user('two-addresses', ['c@qa.box.novu-staging.co', 'd+clerk_test@qa.box.novu-staging.co'], HOUR + 1),
  ];

  await pruneUsers(env);
  assert.deepEqual(ids(), ['at-cutoff']);
});

test('deletes +clerk_test users unused for over 7 days, by last use and not by age', async () => {
  accounts = [
    user('at-cutoff', ['a+clerk_test@novu.co'], 7 * DAY),
    user('past-cutoff', ['b+clerk_test@novu.co'], 7 * DAY + 1),
    user('old-but-used', ['c+clerk_test@novu.co'], DAY, 30 * DAY),
  ];

  await pruneUsers(env);
  assert.deepEqual(ids(), ['at-cutoff', 'old-but-used']);
});

test('makes no room at 69 users', async () => {
  accounts = [...people(67), boxUser('older', 3 * DAY), boxUser('newer', 2 * DAY)];

  assert.deepEqual(await pruneUsers(env), { pruned: [], total: 69 });
});

test('makes room at 70 users, the longest unused first', async () => {
  accounts = [...people(68), boxUser('newer', 2 * DAY), boxUser('older', 3 * DAY)];

  assert.equal((await pruneUsers(env)).total, 69);
  assert(ids().includes('newer') && !ids().includes('older'));
});

test('makes no room with users of the last hour', async () => {
  accounts = [...people(70), boxUser('busy', HOUR)];

  assert.deepEqual(await pruneUsers(env), { pruned: [], total: 71 });
});

test('returns the users left after the cleanup, with those added during it', async () => {
  accounts = [...people(69), user('gone', ['agent+gone.aaaaaa@novu.co'])];
  onDelete = () => {
    accounts.push(user('new', ['new@novu.co']));
  };

  assert.equal((await pruneUsers(env)).total, 70);
});

test('deletes the organizations only the user is in', async () => {
  accounts = [user('gone', ['agent+gone.aaaaaa@novu.co'])];
  organizations = {
    gone: [
      { id: 'own', members_count: 1 },
      { id: 'shared', members_count: 2 },
    ],
  };

  await pruneUsers(env);
  assert.deepEqual(deletedOrganizations, ['own']);
});

test("retries when Clerk's rate limit is reached", async () => {
  accounts = [user('gone', ['agent+gone.aaaaaa@novu.co'])];
  rateLimited = 2;

  await pruneUsers(env);
  assert.deepEqual(ids(), []);
});

test('DELETE /__box/users needs authorization', async () => {
  accounts = [user('gone', ['agent+gone.aaaaaa@novu.co'])];
  const url = new URL('https://box.novu-staging.co/__box/users');

  assert.equal((await users(new Request(url, { method: 'DELETE' }), env, url)).status, 401);
  assert.deepEqual(ids(), ['gone']);
  const allowed = new Request(url, { method: 'DELETE', headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal((await users(allowed, env, url)).status, 200);
  assert.deepEqual(ids(), []);
});
