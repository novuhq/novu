import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { unstable_startWorker } from 'wrangler';

const LOG_PATH = process.env.STEP_RESOLVER_TEST_LOG ?? join(tmpdir(), 'step-resolver-hmac-rotation.log');
const RESOLVE_PATH = `/resolve/${'a'.repeat(24)}/sr-hash/workflow/step`;

const observed: string[] = [];
const note = (line: string) => observed.push(`${new Date().toISOString()} ${line}`);

async function startDispatchWorker(hmacSecret: string) {
  const worker = await unstable_startWorker({
    config: new URL('../wrangler.jsonc', import.meta.url).pathname,
    dev: { server: { port: 0 }, inspector: false, logLevel: 'none' },
    bindings: { STEP_RESOLVER_HMAC_SECRET: { type: 'plain_text', value: hmacSecret } },
  });
  await worker.ready;

  return { worker, url: await worker.url };
}

async function resolve(baseUrl: URL, signingKey: string) {
  const body = JSON.stringify({ payload: {} });
  const timestamp = Date.now();
  const hmac = createHmac('sha256', signingKey).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(new URL(RESOLVE_PATH, baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Novu-Signature': `t=${timestamp},v1=${hmac}` },
    body,
  });
  const result = { status: res.status, error: ((await res.json()) as { error?: string }).error };
  note(`signed with ${signingKey}: ${result.status} ${result.error}`);

  return result;
}

const REACHES_DISPATCH = { status: 502, error: 'Dispatch error' };
const UNAUTHORIZED = { status: 401, error: 'Unauthorized' };

describe('step resolver worker: STEP_RESOLVER_HMAC_SECRET holds a list', () => {
  after(() => writeFileSync(LOG_PATH, `${observed.join('\n')}\n`));

  test('bound to "old,new": a request signed with either key reaches dispatch; another key is refused', async () => {
    const { worker, url } = await startDispatchWorker('old,new');
    try {
      assert.deepEqual(await resolve(url, 'new'), REACHES_DISPATCH);
      assert.deepEqual(await resolve(url, 'old'), REACHES_DISPATCH);
      assert.deepEqual(await resolve(url, 'other'), UNAUTHORIZED);
      assert.deepEqual(await resolve(url, 'old,new'), UNAUTHORIZED);
    } finally {
      await worker.dispose();
    }
  });

  test('bound to ",": every request gets the configuration error', async () => {
    const { worker, url } = await startDispatchWorker(',');
    try {
      assert.deepEqual(await resolve(url, ''), { status: 500, error: 'Server configuration error' });
    } finally {
      await worker.dispose();
    }
  });
});
