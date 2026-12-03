import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, type JsonWebKey, randomBytes } from 'node:crypto';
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
const SESSION_TYP = 'novu-subscriber-session+jwt';
const JWKS_REFETCH_INTERVAL_MS = 30_000;

function signingKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { crv, kty, x, y } = publicKey.export({ format: 'jwk' });
  const kid = createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');

  return {
    kid,
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    jwk: { crv, kty, x, y, kid, alg: 'ES256', use: 'sig' } as JsonWebKey & { kid: string },
  };
}

type SigningKey = ReturnType<typeof signingKey>;

type Answer = 'required' | 'not-required' | 'error';

class FakeApi {
  readonly answers = new Map<string, Answer>();
  readonly lookups: string[] = [];
  readonly signingKeys: SigningKey[] = [signingKey()];
  jwksFetches = 0;
  jwksDelayMs = 0;
  private server: Server = createServer((req, res) => {
    if (req.url === '/.well-known/jwks.json') {
      this.jwksFetches += 1;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ keys: this.signingKeys.map(({ jwk }) => jwk) }));
      }, this.jwksDelayMs);

      return;
    }
    if (req.url === '/v1/internal/subscriber-tokens-requirement') {
      const token = (req.headers.authorization ?? '').replace('Bearer ', '');
      const { environmentId } = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as { environmentId: string };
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

    return this.url();
  }

  url(): string {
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

function sessionClaims(environmentId: string, userId = objectId()) {
  return {
    _id: userId,
    subscriberId: `subscriber-${userId}`,
    organizationId: objectId(),
    environmentId,
    contextKeys: [],
    aud: 'widget_user',
    iss: 'novu_api',
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
}

function session(
  environmentId: string,
  authMethod?: 'token',
  { key = api.signingKeys[0], userId = objectId(), expiresInSeconds = 3600 } = {}
) {
  const claims = { ...sessionClaims(environmentId, userId), exp: Math.floor(Date.now() / 1000) + expiresInSeconds };
  const token = authMethod
    ? jwt.sign({ ...claims, authMethod, scope: [] }, key.privateKey, {
        algorithm: 'ES256',
        header: { alg: 'ES256', typ: SESSION_TYP, kid: key.kid },
      })
    : jwt.sign(claims, JWT_SECRET, { algorithm: 'HS256' });

  return { userId, environmentId, token, label: authMethod ?? 'hash' };
}

type ForgedHeader = { typ?: string; kid?: string };

function forgedTokenSession(environmentId: string, secret: string | Buffer = JWT_SECRET, header: ForgedHeader = {}) {
  const token = jwt.sign({ ...sessionClaims(environmentId), authMethod: 'token', scope: [] }, secret, {
    algorithm: 'HS256',
    header: { alg: 'HS256', ...header },
  });

  return { userId: '', environmentId, token, label: 'forged' };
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

type Upgrade = { status: number; body: unknown; protocol?: string };

// The upgrade's HTTP status and body, which a browser WebSocket cannot read.
function upgrade(baseUrl: URL, subject: Session, via: 'query' | 'protocol' = 'query'): Promise<Upgrade> {
  return rawUpgrade(baseUrl, subject.token, via).then((result) => {
    const protocol = result.protocol ? ` protocol=${result.protocol}` : '';
    const error = (result.body as { error?: string } | null)?.error;
    note(`upgrade ${subject.label} via ${via}: ${result.status}${protocol}${error ? ` ${error}` : ''}`);

    return result;
  });
}

function rawUpgrade(baseUrl: URL, token: string, via: 'query' | 'protocol'): Promise<Upgrade> {
  return new Promise((resolve, reject) => {
    const req = request(new URL(via === 'query' ? `/?token=${token}` : '/', baseUrl), {
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        ...(via === 'protocol' && { 'Sec-WebSocket-Protocol': `novu.v1, novu.session.${token}` }),
      },
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, body: null, protocol: res.headers['sec-websocket-protocol'] });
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
  const ws = new WebSocket(baseUrl.href.replace('http', 'ws'), ['novu.v1', `novu.session.${subject.token}`]);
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

const api = new FakeApi();

describe('socket worker: signed subscriber tokens', () => {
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

  test('connect: without API_URL, a hash session is refused (retryable) and a token session cannot be verified', async () => {
    const unconfigured = await startSocketWorker();
    try {
      const environmentId = objectId();

      expectRefused(await upgrade(unconfigured.url, session(environmentId)), UNAVAILABLE);
      assert.equal((await upgrade(unconfigured.url, session(environmentId, 'token'), 'protocol')).status, 401);
    } finally {
      await unconfigured.worker.dispose();
    }
  });

  test('jwks: concurrent token connects on a fresh isolate share one JWKS download and all open', async () => {
    const fresh = await startSocketWorker(api.url());
    api.jwksDelayMs = 500;
    try {
      const environmentId = objectId();
      api.answers.set(environmentId, 'required');
      const fetchesBefore = api.jwksFetches;

      const sessions = Array.from({ length: 20 }, () => ({ ...session(environmentId, 'token'), label: 'cold-token' }));
      const results = await Promise.all(sessions.map((subject) => upgrade(fresh.url, subject, 'protocol')));

      assert.deepEqual(
        results.map(({ status }) => status),
        sessions.map(() => 101)
      );
      assert.equal(api.jwksFetches - fetchesBefore, 1, `fetched the JWKS ${api.jwksFetches - fetchesBefore} times`);
    } finally {
      api.jwksDelayMs = 0;
      await fresh.worker.dispose();
    }
  });

  test(
    'jwks: a session whose key is cached opens at once while another connect waits on a slow JWKS download',
    { timeout: JWKS_REFETCH_INTERVAL_MS * 3 },
    async () => {
      const fresh = await startSocketWorker(api.url());
      try {
        const environmentId = objectId();
        api.answers.set(environmentId, 'required');
        assert.equal((await upgrade(fresh.url, session(environmentId, 'token'), 'protocol')).status, 101);
        await sleep(JWKS_REFETCH_INTERVAL_MS + 1000);

        api.jwksDelayMs = 3000;
        const madeUp = {
          ...session(environmentId, 'token', { key: { ...api.signingKeys[0], kid: `made-up-${objectId()}` } }),
          label: 'slow-refetch',
        };
        const refetching = upgrade(fresh.url, madeUp, 'protocol');
        await sleep(300);

        const startedAt = performance.now();
        const cached = await upgrade(
          fresh.url,
          { ...session(environmentId, 'token'), label: 'cached-kid' },
          'protocol'
        );
        const waitedMs = performance.now() - startedAt;

        assert.equal(cached.status, 101);
        assert.ok(waitedMs < 1500, `a cached kid waited ${Math.round(waitedMs)} ms for the download`);
        assert.equal((await refetching).status, 401);
      } finally {
        api.jwksDelayMs = 0;
        await fresh.worker.dispose();
      }
    }
  );

  test('connect: a token session offered as a subprotocol, with no token in the URL, opens with novu.v1 echoed', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'required');

    const result = await upgrade(url, session(environmentId, 'token'), 'protocol');

    assert.equal(result.status, 101, JSON.stringify(result.body));
    assert.equal(result.protocol, 'novu.v1');
    assert.equal(api.lookupsFor(environmentId), 0);
  });

  test('connect: an older SDK still opens with a hash session in ?token=, without a subprotocol', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'not-required');

    const result = await upgrade(url, session(environmentId), 'query');

    assert.equal(result.status, 101, JSON.stringify(result.body));
    assert.equal(result.protocol, undefined);
  });

  test('connect: an HS256 session claiming to be a token session is refused, even while tokens are not required', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'not-required');

    for (const via of ['query', 'protocol'] as const) {
      const result = await upgrade(url, forgedTokenSession(environmentId), via);
      assert.equal(result.status, 401, `${via}: ${JSON.stringify(result.body)}`);
    }
  });

  test('connect: an HS256 token signed with the published public key as the secret is refused', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'not-required');
    const [{ jwk, kid }] = api.signingKeys;
    const secrets = [JSON.stringify(jwk), Buffer.from(jwk.x as string, 'base64url'), jwk.x as string];

    for (const secret of secrets) {
      for (const header of [{ typ: SESSION_TYP, kid }, {}] satisfies ForgedHeader[]) {
        const forged = { ...forgedTokenSession(environmentId, secret, header), label: 'public-key-as-secret' };
        const hashLike = {
          ...forged,
          label: 'public-key-as-secret-hash-like',
          token: jwt.sign({ ...sessionClaims(environmentId) }, secret, {
            algorithm: 'HS256',
            header: { alg: 'HS256', ...header },
          }),
        };
        assert.equal((await upgrade(url, forged, 'protocol')).status, 401);
        assert.equal((await upgrade(url, hashLike, 'protocol')).status, 401);
      }
    }
  });

  test('connect: a login token signed by a published key is refused as a session', async () => {
    const environmentId = objectId();
    const [key] = api.signingKeys;
    const loginToken = jwt.sign({ iss: environmentId, aud: 'novu', sub: 'subscriber-1', scope: [] }, key.privateKey, {
      algorithm: 'ES256',
      expiresIn: 60,
      header: { alg: 'ES256', typ: 'novu-subscriber-login+jwt', kid: key.kid },
    });

    const result = await upgrade(
      url,
      { userId: '', environmentId, token: loginToken, label: 'login-token' },
      'protocol'
    );

    assert.equal(result.status, 401);
  });

  test('connect: a token session expiring later than the one-hour session lifetime is refused, though a published key signed it', async () => {
    const environmentId = objectId();
    api.answers.set(environmentId, 'required');

    const longLived = { ...session(environmentId, 'token', { expiresInSeconds: 2 * 3600 }), label: 'token-2h' };
    const result = await upgrade(url, longLived, 'protocol');

    assert.equal(result.status, 401, JSON.stringify(result.body));
    assert.equal((await upgrade(url, session(environmentId, 'token'), 'protocol')).status, 101);
  });

  test(
    'jwks: concurrent upgrades with made-up kids on a warm isolate fetch the JWKS at most once',
    { timeout: JWKS_REFETCH_INTERVAL_MS * 3 },
    async () => {
      const environmentId = objectId();
      api.answers.set(environmentId, 'required');
      assert.equal((await upgrade(url, session(environmentId, 'token'), 'protocol')).status, 101);
      await sleep(JWKS_REFETCH_INTERVAL_MS + 1000);

      const fetchesBefore = api.jwksFetches;
      const madeUp = Array.from({ length: 20 }, () => ({
        ...session(environmentId, 'token', { key: { ...api.signingKeys[0], kid: `made-up-${objectId()}` } }),
        label: 'concurrent-made-up-kid',
      }));
      const results = await Promise.all(madeUp.map((subject) => upgrade(url, subject, 'protocol')));

      assert.deepEqual(
        results.map(({ status }) => status),
        madeUp.map(() => 401)
      );
      assert.ok(api.jwksFetches - fetchesBefore <= 1, `fetched the JWKS ${api.jwksFetches - fetchesBefore} times`);
    }
  );

  test(
    'rotation: a session signed by a key published after start is accepted once the refetch window passed',
    { timeout: JWKS_REFETCH_INTERVAL_MS * 3 },
    async () => {
      const environmentId = objectId();
      api.answers.set(environmentId, 'required');
      assert.equal((await upgrade(url, session(environmentId, 'token'), 'protocol')).status, 101);

      const rotatedIn = signingKey();
      api.signingKeys.unshift(rotatedIn);
      note('rotation: new key published ahead of the old one');
      const fromNewKey = { ...session(environmentId, 'token', { key: rotatedIn }), label: 'token-new-key' };
      const fromOldKey = { ...session(environmentId, 'token', { key: api.signingKeys[1] }), label: 'token-old-key' };

      const fetchesBefore = api.jwksFetches;
      const madeUp = Array.from({ length: 10 }, () => ({
        ...session(environmentId, 'token', { key: { ...rotatedIn, kid: `made-up-${objectId()}` } }),
        label: 'made-up-kid',
      }));
      for (const subject of madeUp) {
        assert.equal((await upgrade(url, subject, 'protocol')).status, 401);
      }
      assert.ok(
        api.jwksFetches - fetchesBefore <= 1,
        `made-up kids fetched the JWKS ${api.jwksFetches - fetchesBefore} times`
      );

      await sleep(JWKS_REFETCH_INTERVAL_MS + 1000);
      note('rotation: refetch window passed');

      assert.equal((await upgrade(url, fromNewKey, 'protocol')).status, 101);
      assert.equal((await upgrade(url, fromOldKey, 'protocol')).status, 101);
    }
  );

  test(
    'delivery: hash sockets are closed with 4003 and token sockets keep receiving once the sender says tokens are required',
    { timeout: 30_000 },
    async () => {
      const environmentId = objectId();
      api.answers.set(environmentId, 'not-required');
      const hash = session(environmentId);
      const tokenSession = session(environmentId, 'token', { userId: hash.userId });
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
