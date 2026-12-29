import { createHmac, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jwt from 'jsonwebtoken';
import { createJwksPublicKeys, JWKS_MAX_AGE_MS, JWKS_REFETCH_INTERVAL_MS } from './jwks-public-keys';
import { toPublicSigningJwk } from './token-signing-algorithms';
import { SUBSCRIBER_SESSION_TYP, verifySubscriberSession } from './verify-subscriber-session';

const JWT_SECRET = 'verify-subscriber-session-secret';
const LOG_PATH = process.env.SUBSCRIBER_SESSION_VERIFIER_LOG ?? join(tmpdir(), 'subscriber-session-verifier.log');
const LOGIN_TYP = 'novu-subscriber-login+jwt';
const TOPIC_GRANT_TYP = 'novu-subscriber-topic-grant+jwt';

const observed: string[] = [];

const SESSION = {
  _id: 'subscriber-object-id',
  subscriberId: 'subscriber-1',
  organizationId: 'org-1',
  environmentId: 'env-1',
  contextKeys: [],
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
};

function newSigningKey() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  return { privateKey, jwk: toPublicSigningJwk('ES256', privateKey) };
}

type SigningKey = ReturnType<typeof newSigningKey>;

function tokenSession(key: SigningKey, claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  return jwt.sign(sessionPayload(claims), key.privateKey, {
    algorithm: 'ES256',
    header: { alg: 'ES256', typ: SUBSCRIBER_SESSION_TYP, kid: key.jwk.kid, ...header },
  });
}

function hashSession(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  return jwt.sign(sessionPayload({ authMethod: undefined, ...claims }), JWT_SECRET, {
    algorithm: 'HS256',
    header: { alg: 'HS256', ...header },
  });
}

function base64url(value: object | Buffer): string {
  return (Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value))).toString('base64url');
}

/** Builds a token by hand, for headers and keys jsonwebtoken refuses to sign with. */
function handSigned(header: object, payload: object, hmacSecret?: string | Buffer): string {
  const signingInput = `${base64url(header)}.${base64url(payload)}`;
  const signature = hmacSecret ? createHmac('sha256', hmacSecret).update(signingInput).digest('base64url') : '';

  return `${signingInput}.${signature}`;
}

function sessionPayload(claims: Record<string, unknown> = {}) {
  return {
    ...SESSION,
    authMethod: 'token',
    scope: [],
    aud: 'widget_user',
    iss: 'novu_api',
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims,
  };
}

class FakeJwks {
  keys: unknown[] = [];
  failing = false;
  fetches = 0;
  delayMs = 0;
  private server: Server = createServer((req, res) => {
    if (req.url !== '/.well-known/jwks.json') {
      res.writeHead(404).end();

      return;
    }
    this.fetches += 1;
    if (this.failing) {
      res.writeHead(503).end();

      return;
    }
    setTimeout(
      () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: this.keys })),
      this.delayMs
    );
  });

  publish(...jwks: unknown[]) {
    this.keys = jwks;
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));

    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

describe('verifySubscriberSession with public keys from a JWKS endpoint', () => {
  const jwks = new FakeJwks();
  let apiRootUrl: string;
  let clock: number;

  function verifier() {
    const publicKey = createJwksPublicKeys(apiRootUrl, { now: () => clock });

    return async (label: string, token: string, options?: { ignoreExpiration?: boolean }) => {
      const session = await verifySubscriberSession(token, { jwtSecret: JWT_SECRET, publicKey }, options);
      observed.push(`${label}: ${session ? `accepted ${session.authMethod ?? 'hash'}` : 'refused'}`);

      return session;
    };
  }

  beforeAll(async () => {
    apiRootUrl = await jwks.start();
  });

  beforeEach(() => {
    clock = Date.now();
    jwks.failing = false;
    jwks.fetches = 0;
    jwks.delayMs = 0;
  });

  afterAll(async () => {
    await jwks.stop();
    writeFileSync(LOG_PATH, `${observed.join('\n')}\n`);
  });

  it('accepts a token session signed by a published key and a hash session signed with JWT_SECRET', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();

    expect(await verify('ES256 token session', tokenSession(key))).toMatchObject({
      subscriberId: 'subscriber-1',
      authMethod: 'token',
    });
    expect(await verify('HS256 hash session', hashSession())).toMatchObject({ subscriberId: 'subscriber-1' });
  });

  it('refuses an HS256 token signed with the published public key as the HMAC secret', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();
    const publicPem = createPublicKey(key.privateKey).export({ type: 'spki', format: 'pem' }) as string;
    const header = { alg: 'HS256', typ: SUBSCRIBER_SESSION_TYP, kid: key.jwk.kid };

    for (const [label, secret] of [
      ['public PEM', publicPem],
      ['public JWK JSON', JSON.stringify(key.jwk)],
      ['public JWK x', Buffer.from(key.jwk.x as string, 'base64url')],
    ] as const) {
      expect(await verify(`HS256 with ${label}`, handSigned(header, sessionPayload(), secret))).toBeUndefined();
    }
  });

  it('refuses alg none and algorithms it has no family for', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();

    expect(
      await verify('alg none', handSigned({ alg: 'none', typ: SUBSCRIBER_SESSION_TYP }, sessionPayload()))
    ).toBeUndefined();
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const rs256 = jwt.sign(sessionPayload(), rsa, {
      algorithm: 'RS256',
      header: { alg: 'RS256', typ: SUBSCRIBER_SESSION_TYP, kid: key.jwk.kid },
    });
    expect(await verify('RS256 under a published kid', rs256)).toBeUndefined();
    const es384 = jwt.sign(sessionPayload(), generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey, {
      algorithm: 'ES384',
      header: { alg: 'ES384', typ: SUBSCRIBER_SESSION_TYP, kid: key.jwk.kid },
    });
    expect(await verify('ES384 under a published kid', es384)).toBeUndefined();
  });

  it('refuses a published key under an alg it does not belong to', async () => {
    const key = newSigningKey();
    jwks.publish({ ...key.jwk, alg: 'HS256' });
    const verify = verifier();

    expect(await verify('ES256 session whose key is published as HS256', tokenSession(key))).toBeUndefined();
    expect(await verify('HS256 session carrying an ES256 kid', hashSession({}, { kid: key.jwk.kid }))).toMatchObject({
      subscriberId: 'subscriber-1',
    });
  });

  it('refuses a login token or a topic grant signed by a published key', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();

    expect(await verify('login token as session', tokenSession(key, {}, { typ: LOGIN_TYP }))).toBeUndefined();
    expect(await verify('topic grant as session', tokenSession(key, {}, { typ: TOPIC_GRANT_TYP }))).toBeUndefined();
    expect(await verify('session without typ', tokenSession(key, {}, { typ: undefined }))).toBeUndefined();
  });

  it('refuses an HS256 session that claims to be a token session, or carries the token session typ', async () => {
    const verify = verifier();

    expect(await verify('HS256 claiming authMethod token', hashSession({ authMethod: 'token' }))).toBeUndefined();
    expect(
      await verify('HS256 with the session typ', hashSession({}, { typ: SUBSCRIBER_SESSION_TYP }))
    ).toBeUndefined();
  });

  it('refuses an expired session unless the caller ignores expiry, and another audience always', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();
    const expired = tokenSession(key, { exp: Math.floor(Date.now() / 1000) - 10 });

    expect(await verify('expired token session', expired)).toBeUndefined();
    expect(await verify('expired token session, expiry ignored', expired, { ignoreExpiration: true })).toMatchObject({
      authMethod: 'token',
    });
    const dashboardUser = jwt.sign({ _id: 'user-1' }, JWT_SECRET, { algorithm: 'HS256', expiresIn: 60 });
    expect(await verify('dashboard user JWT', dashboardUser)).toBeUndefined();
    expect(await verify('not a token', 'not-a-token')).toBeUndefined();
  });

  it('refuses a token whose payload is not valid JSON instead of throwing', async () => {
    const verify = verifier();
    const [header, payload, signature] = hashSession({}, { typ: 'JWT' }).split('.');
    const controlCharacter = base64url(Buffer.from('{"subscriberId":"subscriber\u0001"}'));

    expect(await verify('control character', `${header}.${controlCharacter}.${signature}`)).toBeUndefined();
    expect(await verify('truncated payload', `${header}.${payload.slice(0, 60)}.${signature}`)).toBeUndefined();
  });

  it('refuses a token session that outlives the session lifetime, or has no expiry, even when a published key signed it', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();
    const now = Math.floor(Date.now() / 1000);

    expect(await verify('token session expiring in 2 h', tokenSession(key, { exp: now + 2 * 3600 }))).toBeUndefined();
    const { exp: _exp, ...withoutExp } = sessionPayload();
    const neverExpires = jwt.sign(withoutExp, key.privateKey, {
      algorithm: 'ES256',
      header: { alg: 'ES256', typ: SUBSCRIBER_SESSION_TYP, kid: key.jwk.kid },
    });
    expect(await verify('token session without exp', neverExpires)).toBeUndefined();
    expect(await verify('token session expiring in 1 h', tokenSession(key, { exp: now + 3600 }))).toMatchObject({
      authMethod: 'token',
    });
    expect(await verify('hash session expiring in 15 days', hashSession({ exp: now + 15 * 24 * 3600 }))).toMatchObject({
      subscriberId: 'subscriber-1',
    });
  });

  it('accepts sessions from the previous key through a rotation, then refuses them once the key is unpublished', async () => {
    const oldKey = newSigningKey();
    const newKey = newSigningKey();
    jwks.publish(oldKey.jwk);
    const verify = verifier();
    const fromOld = tokenSession(oldKey);

    expect(await verify('rotation old: old session', fromOld)).toBeDefined();
    jwks.publish(oldKey.jwk, newKey.jwk);
    clock += JWKS_REFETCH_INTERVAL_MS;
    expect(await verify('rotation old,new: old session', fromOld)).toBeDefined();
    jwks.publish(newKey.jwk, oldKey.jwk);
    expect(await verify('rotation new,old: new session', tokenSession(newKey))).toBeDefined();
    expect(await verify('rotation new,old: old session', fromOld)).toBeDefined();

    jwks.publish(newKey.jwk);
    clock += JWKS_MAX_AGE_MS;
    expect(await verify('rotation new: new session', tokenSession(newKey))).toBeDefined();
    expect(await verify('rotation new: old session', fromOld)).toBeUndefined();
  });

  it('picks up a key published after start once the refetch window passed, and fetches at most once per window', async () => {
    const first = newSigningKey();
    const added = newSigningKey();
    jwks.publish(first.jwk);
    const verify = verifier();

    expect(await verify('first key', tokenSession(first))).toBeDefined();
    jwks.publish(first.jwk, added.jwk);

    const madeUp = Array.from({ length: 20 }, (_, index) => tokenSession(first, {}, { kid: `made-up-${index}` }));
    const results = await Promise.all(madeUp.map((token, index) => verify(`made-up kid ${index}`, token)));
    expect(results.every((result) => result === undefined)).toBe(true);
    expect(await verify('added key inside the window', tokenSession(added))).toBeUndefined();
    expect(jwks.fetches).toBe(1);

    clock += JWKS_REFETCH_INTERVAL_MS;
    expect(await verify('added key after the window', tokenSession(added))).toBeDefined();
    expect(jwks.fetches).toBe(2);
  });

  it('verifies a session whose key is cached at once while an unknown kid waits on a slow JWKS download', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();
    expect(await verify('key loaded', tokenSession(key))).toBeDefined();

    clock += JWKS_REFETCH_INTERVAL_MS;
    jwks.delayMs = 2000;
    const refetching = verify('unknown kid starts a slow download', tokenSession(key, {}, { kid: 'rotated-in' }));
    const startedAt = performance.now();

    expect(await verify('cached kid during the download', tokenSession(key))).toBeDefined();
    expect(performance.now() - startedAt).toBeLessThan(500);
    expect(await refetching).toBeUndefined();
  });

  it('reads an API root URL with a long run of slashes quickly', () => {
    const startedAt = performance.now();
    createJwksPublicKeys(`https://api.example.com${'/'.repeat(100_000)}v1`);
    expect(performance.now() - startedAt).toBeLessThan(100);
  });

  it('keeps hash sessions working while the JWKS endpoint is down, and token sessions only on keys it already loaded', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const loaded = verifier();
    expect(await loaded('before the outage', tokenSession(key))).toBeDefined();
    jwks.failing = true;
    clock += JWKS_REFETCH_INTERVAL_MS;
    const coldStart = verifier();

    expect(await loaded('known kid during the outage', tokenSession(key))).toBeDefined();
    expect(await loaded('unknown kid during the outage', tokenSession(key, {}, { kid: 'rotated-in' }))).toBeUndefined();
    expect(await coldStart('token session, JWKS down from start', tokenSession(key))).toBeUndefined();
    for (const verify of [loaded, coldStart]) {
      expect(await verify('hash session during the outage', hashSession())).toBeDefined();
    }
  });

  it('stops trusting loaded keys once no refresh has succeeded for an hour, until one succeeds again', async () => {
    const key = newSigningKey();
    jwks.publish(key.jwk);
    const verify = verifier();
    expect(await verify('before the outage', tokenSession(key))).toBeDefined();
    jwks.failing = true;

    clock += 59 * 60_000;
    expect(await verify('outage for 59 min', tokenSession(key))).toBeDefined();
    clock += 2 * 60_000;
    expect(await verify('outage for 61 min', tokenSession(key))).toBeUndefined();
    expect(await verify('hash session after 61 min of outage', hashSession())).toBeDefined();

    jwks.failing = false;
    clock += JWKS_REFETCH_INTERVAL_MS;
    expect(await verify('endpoint back', tokenSession(key))).toBeDefined();
  });
});
