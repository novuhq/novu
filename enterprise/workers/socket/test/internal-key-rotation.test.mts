import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import jwt from 'jsonwebtoken';
import { unstable_startWorker } from 'wrangler';

const JWT_SECRET = 'socket-worker-test-secret';
const LOG_PATH =
  process.env.INTERNAL_KEY_ROTATION_TEST_LOG ?? join(tmpdir(), 'socket-worker-internal-key-rotation.log');

const observed: string[] = [];
const note = (line: string) => observed.push(`${new Date().toISOString()} ${line}`);

// Stands in for the API: records the internal key each presence report carries.
class FakeApi {
  readonly presenceKeys: (string | undefined)[] = [];
  private server: Server = createServer((req, res) => {
    if (req.url === '/v1/internal/subscriber-online-state') {
      const key = req.headers['x-novu-internal-key'];
      this.presenceKeys.push(Array.isArray(key) ? key.join(',') : key);
      note(`presence report carried X-Novu-Internal-Key: ${key}`);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { required: false } }));
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));

    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

function objectId(): string {
  return randomBytes(12).toString('hex');
}

async function startSocketWorker(internalApiKey: string, apiUrl: string) {
  const worker = await unstable_startWorker({
    config: new URL('../wrangler.jsonc', import.meta.url).pathname,
    env: 'local',
    dev: { server: { port: 0 }, inspector: false, logLevel: 'none' },
    bindings: {
      JWT_SECRET: { type: 'plain_text', value: JWT_SECRET },
      INTERNAL_API_KEY: { type: 'plain_text', value: internalApiKey },
      API_URL: { type: 'plain_text', value: apiUrl },
    },
  });
  await worker.ready;

  return { worker, url: await worker.url };
}

async function send(baseUrl: URL, bearer: string): Promise<number> {
  const res = await fetch(new URL('/send', baseUrl), {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: objectId(),
      environmentId: objectId(),
      event: 'notification_received',
      data: {},
      contextKeys: [],
    }),
  });
  await res.body?.cancel();
  note(`/send with Bearer ${bearer}: ${res.status}`);

  return res.status;
}

describe('socket worker: INTERNAL_API_KEY holds a list', () => {
  const api = new FakeApi();
  let socketWorker: Awaited<ReturnType<typeof startSocketWorker>>;

  before(async () => {
    socketWorker = await startSocketWorker('old,new', await api.start());
  });

  after(async () => {
    await socketWorker.worker.dispose();
    await api.stop();
    writeFileSync(LOG_PATH, `${observed.join('\n')}\n`);
  });

  test('/send accepts either listed key and refuses any other value', async () => {
    assert.equal(await send(socketWorker.url, 'new'), 200);
    assert.equal(await send(socketWorker.url, 'old'), 200);
    assert.equal(await send(socketWorker.url, 'other'), 401);
    assert.equal(await send(socketWorker.url, 'old,new'), 401);
  });

  test('presence reports to the API carry the first listed key', async () => {
    const userId = objectId();
    const token = jwt.sign(
      {
        _id: userId,
        subscriberId: `subscriber-${userId}`,
        organizationId: objectId(),
        environmentId: objectId(),
        contextKeys: [],
      },
      JWT_SECRET,
      { algorithm: 'HS256', audience: 'widget_user', issuer: 'novu_api', expiresIn: '1h' }
    );
    const ws = new WebSocket(`${socketWorker.url.href.replace('http', 'ws')}?token=${token}`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('socket did not open')));
    });

    for (let waited = 0; api.presenceKeys.length === 0 && waited < 5000; waited += 100) {
      await sleep(100);
    }
    ws.close();

    assert.deepEqual(api.presenceKeys, ['old']);
  });
});
