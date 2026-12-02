import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import jwt from 'jsonwebtoken';
import { unstable_startWorker } from 'wrangler';

const JWT_SECRET = 'socket-worker-test-secret';
const INTERNAL_API_KEY = 'socket-worker-test-internal-key';
const REQUIREMENT_TTL_MS = 60_000;
const LOG_PATH = process.env.SOCKET_WORKER_TEST_LOG ?? join(tmpdir(), 'socket-worker-subscriber-tokens.log');

type Answer = 'required' | 'not-required' | 'error';

// Stands in for the API: answers the requirement per environment and counts the lookups.
class FakeApi {
  readonly answers = new Map<string, Answer>();
  readonly lookups: string[] = [];
  private server: Server = createServer((req, res) => {
    if (req.url === '/v1/internal/subscriber-tokens-requirement') {
      const token = (req.headers.authorization ?? '').replace('Bearer ', '');
      const { environmentId } = jwt.verify(token, JWT_SECRET) as { environmentId: string };
      this.lookups.push(environmentId);
      const answer = this.answers.get(environmentId) ?? 'not-required';
      if (answer === 'error') {
        res.writeHead(500).end();

        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { required: answer === 'required' } }));

      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));

    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  lookupsFor(environmentId: string): number {
    return this.lookups.filter((id) => id === environmentId).length;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

const observed: string[] = [];
const note = (line: string) => observed.push(`${new Date().toISOString()} ${line}`);

function objectId(): string {
  return randomBytes(12).toString('hex');
}

function session(environmentId: string, authMethod?: 'token') {
  const userId = objectId();
  const token = jwt.sign(
    {
      _id: userId,
      subscriberId: `subscriber-${userId}`,
      organizationId: objectId(),
      environmentId,
      contextKeys: [],
      ...(authMethod && { authMethod }),
    },
    JWT_SECRET,
    { algorithm: 'HS256', audience: 'widget_user', issuer: 'novu_api', expiresIn: '15d' }
  );

  return { userId, environmentId, token, label: authMethod ?? 'hash' };
}

type Session = ReturnType<typeof session>;

async function startSocketWorker(apiUrl?: string) {
  const worker = await unstable_startWorker({
    config: new URL('../wrangler.jsonc', import.meta.url).pathname,
    env: 'local',
    dev: { server: { port: 0 }, inspector: false, logLevel: 'none' },
    bindings: {
      JWT_SECRET: { type: 'plain_text', value: JWT_SECRET },
      INTERNAL_API_KEY: { type: 'plain_text', value: INTERNAL_API_KEY },
      ...(apiUrl ? { API_URL: { type: 'plain_text', value: apiUrl } } : {}),
    },
  });
  await worker.ready;

  return { worker, url: await worker.url };
}

type Upgrade = { status: number; body: unknown };

// The upgrade's HTTP status and body, which a browser WebSocket cannot read.
function upgrade(baseUrl: URL, { token }: Session): Promise<Upgrade> {
  return new Promise((resolve, reject) => {
    const req = request(new URL(`/?token=${token}`, baseUrl), {
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
      },
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, body: null });
    });
    req.on('response', (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : null }));
    });
    req.on('error', reject);
    req.end();
  });
}

type OpenSocket = { messages: string[]; closed: Promise<{ code: number; reason: string }>; close: () => void };

async function open(baseUrl: URL, subject: Session): Promise<OpenSocket> {
  const ws = new WebSocket(`${baseUrl.href.replace('http', 'ws')}?token=${subject.token}`);
  const messages: string[] = [];
  ws.addEventListener('message', (event) => {
    const { event: name } = JSON.parse(String(event.data));
    messages.push(name);
    note(`${subject.label} socket received ${name}`);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    ws.addEventListener('close', ({ code, reason }) => {
      note(`${subject.label} socket closed ${code} ${reason}`);
      resolve({ code, reason });
    })
  );
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', () => reject(new Error(`${subject.label} socket did not open`)));
  });

  return { messages, closed, close: () => ws.close() };
}

async function send(baseUrl: URL, subject: Session, event: string, subscriberTokensRequired?: boolean) {
  const res = await fetch(new URL('/send', baseUrl), {
    method: 'POST',
    headers: { Authorization: `Bearer ${INTERNAL_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: subject.userId,
      environmentId: subject.environmentId,
      event,
      data: {},
      contextKeys: [],
      ...(subscriberTokensRequired !== undefined && { subscriberTokensRequired }),
    }),
  });
  assert.equal(res.status, 200);
  await sleep(300);
}

function within<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([promise, sleep(ms).then(() => Promise.reject(new Error(`${label} not within ${ms} ms`)))]);
}

const TOKEN_REQUIRED = { status: 401, error: 'subscriber_token_required' };
const UNAVAILABLE = { status: 503, error: 'subscriber_tokens_requirement_unavailable' };

function expectRefused(result: Upgrade, expected: { status: number; error: string }) {
  assert.equal(result.status, expected.status, JSON.stringify(result.body));
  assert.equal((result.body as { error?: string } | null)?.error, expected.error);
}

describe('socket worker: signed subscriber tokens', () => {
  const api = new FakeApi();
  let socketWorker: Awaited<ReturnType<typeof startSocketWorker>>;
  let url: URL;

  before(async () => {
    socketWorker = await startSocketWorker(await api.start());
    url = socketWorker.url;
  });

  after(async () => {
    await socketWorker.worker.dispose();
    await api.stop();
    writeFileSync(LOG_PATH, `${observed.join('\n')}\n`);
  });

  test('connect: a hash session is accepted while the environment does not require tokens', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'not-required');

    assert.equal((await upgrade(url, session(environmentId))).status, 101);
  });

  test('connect: a hash session is refused while the environment requires tokens; a token session is accepted without a lookup', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'required');

    expectRefused(await upgrade(url, session(environmentId)), TOKEN_REQUIRED);
    assert.equal((await upgrade(url, session(environmentId, 'token'))).status, 101);
    assert.equal(api.lookupsFor(environmentId), 1);
  });

  test('connect: when the requirement cannot be read, a hash session is refused (retryable) and a token session is accepted', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'error');

    expectRefused(await upgrade(url, session(environmentId)), UNAVAILABLE);
    assert.equal((await upgrade(url, session(environmentId, 'token'))).status, 101);
  });

  test('connect: without API_URL, a hash session is refused (retryable) and a token session is accepted', async () => {
    const unconfigured = await startSocketWorker();
    try {
      const environmentId = objectId();

      expectRefused(await upgrade(unconfigured.url, session(environmentId)), UNAVAILABLE);
      assert.equal((await upgrade(unconfigured.url, session(environmentId, 'token'))).status, 101);
    } finally {
      await unconfigured.worker.dispose();
    }
  });

  test(
    'delivery: hash sockets are closed with 4003 and token sockets keep receiving once the sender says tokens are required',
    { timeout: 30_000 },
    async () => {
      const environmentId = objectId();
      api.answers.set(environmentId, 'not-required');
      const hash = session(environmentId);
      const token = { ...session(environmentId, 'token'), userId: hash.userId };
      const tokenSession = {
        ...token,
        token: jwt.sign({ ...(jwt.decode(token.token) as object), _id: hash.userId }, JWT_SECRET),
      };
      const hashSocket = await open(url, hash);
      const tokenSocket = await open(url, tokenSession);

      await send(url, hash, 'notification_received');
      assert.deepEqual(hashSocket.messages, ['notification_received']);
      assert.deepEqual(tokenSocket.messages, ['notification_received']);

      await send(url, hash, 'notification_received', true);

      // Node's WebSocket client reports a server close only after its close-handshake timeout
      assert.deepEqual(await within(hashSocket.closed, 20_000, 'hash socket close'), {
        code: 4003,
        reason: 'subscriber_token_required',
      });
      assert.deepEqual(hashSocket.messages, ['notification_received']);
      assert.deepEqual(tokenSocket.messages, ['notification_received', 'notification_received']);
      await send(url, hash, 'unread_count_changed', true);
      assert.deepEqual(tokenSocket.messages, [
        'notification_received',
        'notification_received',
        'unread_count_changed',
      ]);
      tokenSocket.close();
    }
  );

  test(
    'cache: a setting change reaches new connects once the 60 s cache expires; an API outage then refuses hash sessions',
    { timeout: REQUIREMENT_TTL_MS * 2 },
    async () => {
      const switched = objectId();
      const outage = objectId();
      api.answers.set(switched, 'not-required');
      api.answers.set(outage, 'not-required');

      assert.equal((await upgrade(url, session(switched))).status, 101);
      assert.equal((await upgrade(url, session(outage))).status, 101);

      api.answers.set(switched, 'required');
      api.answers.set(outage, 'error');
      note('setting switched on for one environment, API failing for the other');
      assert.equal((await upgrade(url, session(switched))).status, 101, 'warm cache still answers not required');
      assert.equal(api.lookupsFor(switched), 1);

      await sleep(REQUIREMENT_TTL_MS + 1000);
      note('cache expired');

      expectRefused(await upgrade(url, session(switched)), TOKEN_REQUIRED);
      assert.equal(api.lookupsFor(switched), 2);
      expectRefused(await upgrade(url, session(outage)), UNAVAILABLE);
      assert.equal((await upgrade(url, session(outage, 'token'))).status, 101);
    }
  );
});
