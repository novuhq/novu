import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, mock, test } from 'node:test';

// The one-hour trust window is too long for the workerd harness: this runs the worker's own cache in Node, with
// Web Crypto and fetch against a JWKS server over HTTP, and only the clock mocked.
const REFETCH_INTERVAL_MS = 30_000;

const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const { crv, kty, x, y } = publicKey.export({ format: 'jwk' });
const kid = createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');

let failing = false;
const server = createServer((_req, res) => {
  if (failing) {
    res.writeHead(503).end();

    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ keys: [{ crv, kty, x, y, kid, alg: 'ES256', use: 'sig' }] }));
});
let env: { API_URL: string };
type GetPublicKey = (env: { API_URL: string }, alg: 'ES256', kid: string) => Promise<CryptoKey | undefined>;
let getPublicKey: GetPublicKey;

before(async () => {
  // Loaded by path at runtime: its Workers types belong to the worker tsconfig, not this Node test's.
  ({ getPublicKey } = (await import(new URL('../src/session-keys.ts', import.meta.url).href)) as {
    getPublicKey: GetPublicKey;
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  env = { API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
});

after(() => {
  mock.timers.reset();
  server.close();
});

test('loaded keys stop verifying once no refresh has succeeded for an hour, until one succeeds again', async () => {
  const lookup = () => getPublicKey(env, 'ES256', kid);
  assert.ok(await lookup(), 'loaded');

  failing = true;
  mock.timers.tick(59 * 60_000);
  assert.ok(await lookup(), 'outage for 59 min: the last keys still verify');
  mock.timers.tick(2 * 60_000);
  assert.equal(await lookup(), undefined, 'outage for 61 min: removed keys must not stay trusted');

  failing = false;
  mock.timers.tick(REFETCH_INTERVAL_MS);
  assert.ok(await lookup(), 'endpoint back: keys verify again');
});

test('a download whose request was canceled does not block lookups after the refetch window', async (t) => {
  failing = false;
  const freshCacheEnv = { API_URL: `${env.API_URL}/fresh-cache` };
  t.mock.method(globalThis, 'fetch', () => new Promise<never>(() => {}), { times: 1 });
  void getPublicKey(freshCacheEnv, 'ES256', kid);

  mock.timers.tick(REFETCH_INTERVAL_MS);
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<'timed out'>((resolve) => {
    timer = setTimeout(() => resolve('timed out'), 2_000);
  });
  const result = await Promise.race([getPublicKey(freshCacheEnv, 'ES256', kid), timedOut]);
  clearTimeout(timer);

  assert.notEqual(result, 'timed out', 'the next lookup waited on the canceled download');
  assert.ok(result, 'the next lookup downloaded the keys itself');
});

test('an older download finishing after a newer one does not restore a removed key', async (t) => {
  const removed = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
  const removedKid = 'removed-kid';
  const published = { crv, kty, x, y, kid, alg: 'ES256', use: 'sig' };
  const jwks = (keys: object[]) => Response.json({ keys });
  let answerOlder: (response: Response) => void = () => {};
  const olderResponse = new Promise<Response>((resolve) => {
    answerOlder = resolve;
  });
  const fetchMock = t.mock.method(globalThis, 'fetch', () => olderResponse);
  const slowCacheEnv = { API_URL: `${env.API_URL}/slow-older-download` };

  const olderLookup = getPublicKey(slowCacheEnv, 'ES256', removedKid);
  mock.timers.tick(REFETCH_INTERVAL_MS);
  fetchMock.mock.mockImplementation(async () => jwks([published]));
  assert.ok(await getPublicKey(slowCacheEnv, 'ES256', kid), 'the newer download, without the removed key, is loaded');

  answerOlder(jwks([published, { ...removed, kid: removedKid, alg: 'ES256', use: 'sig' }]));
  await olderLookup;

  assert.equal(
    await getPublicKey(slowCacheEnv, 'ES256', removedKid),
    undefined,
    'the older download restored the removed key'
  );
});
