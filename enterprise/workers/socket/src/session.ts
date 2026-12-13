import jwt, { type JwtData } from '@tsndr/cloudflare-worker-jwt';
import { getPublicKey, isTokenSigningAlgorithm, type TokenSigningAlgorithm } from './session-keys';
import { TOKEN_AUTH_METHOD } from './subscriber-tokens';
import type { IEnv } from './types';

export const SOCKET_PROTOCOL = 'novu.v1';
const SESSION_PROTOCOL_PREFIX = 'novu.session.';
const SUBSCRIBER_SESSION_TYP = 'novu-subscriber-session+jwt';
const SUBSCRIBER_SESSION_AUDIENCE = 'widget_user';
const SUBSCRIBER_SESSION_MAX_LIFETIME_SECONDS = 60 * 60;
const CLOCK_TOLERANCE_SECONDS = 60;

export interface ISubscriberSessionPayload {
  _id?: string;
  subscriberId?: string;
  organizationId?: string;
  environmentId?: string;
  contextKeys?: string[];
  authMethod?: typeof TOKEN_AUTH_METHOD;
}

type Session = JwtData<ISubscriberSessionPayload, { kid?: string }>;

export function offeredProtocols(request: Request): string[] {
  return (request.headers.get('Sec-WebSocket-Protocol') ?? '')
    .split(',')
    .map((protocol) => protocol.trim())
    .filter(Boolean);
}

export function readSessionToken(request: Request): string | undefined {
  const offered = offeredProtocols(request).find((protocol) => protocol.startsWith(SESSION_PROTOCOL_PREFIX));

  return offered
    ? offered.slice(SESSION_PROTOCOL_PREFIX.length)
    : new URL(request.url).searchParams.get('token') || undefined;
}

let cachedHmacKey: { secret: string; key: Promise<CryptoKey> } | undefined;

// The library imports a string secret byte-per-char, which breaks for a non-ASCII JWT_SECRET the API encodes as UTF-8
function getHmacKey(secret: string): Promise<CryptoKey> {
  if (cachedHmacKey?.secret !== secret) {
    cachedHmacKey = {
      secret,
      key: crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
        'verify',
      ]),
    };
  }

  return cachedHmacKey.key;
}

// verify() throws instead of returning undefined when the token cannot be decoded
async function verifyWith(token: string, key: CryptoKey, algorithm: string): Promise<Session | undefined> {
  return jwt.verify<ISubscriberSessionPayload, { kid?: string }>(token, key, { algorithm }).catch(() => undefined);
}

async function verifyHashSession(env: IEnv, token: string): Promise<Session | undefined> {
  const session = await verifyWith(token, await getHmacKey(env.JWT_SECRET), 'HS256');

  const isForgedTokenSession =
    session?.header.typ === SUBSCRIBER_SESSION_TYP || session?.payload.authMethod === TOKEN_AUTH_METHOD;

  return isForgedTokenSession ? undefined : session;
}

async function verifyTokenSession(
  env: IEnv,
  token: string,
  alg: TokenSigningAlgorithm,
  kid: unknown
): Promise<Session | undefined> {
  const key = typeof kid === 'string' ? await getPublicKey(env, alg, kid) : undefined;
  const session = key ? await verifyWith(token, key, alg) : undefined;

  if (session?.header.typ !== SUBSCRIBER_SESSION_TYP || session.payload.authMethod !== TOKEN_AUTH_METHOD) {
    return undefined;
  }

  const latestExp = Math.floor(Date.now() / 1000) + SUBSCRIBER_SESSION_MAX_LIFETIME_SECONDS + CLOCK_TOLERANCE_SECONDS;
  const { exp } = session.payload;

  return typeof exp === 'number' && exp <= latestExp ? session : undefined;
}

export async function verifySession(env: IEnv, token: string): Promise<ISubscriberSessionPayload | undefined> {
  let header: Session['header'];
  try {
    header = jwt.decode<ISubscriberSessionPayload, { kid?: string }>(token).header;
  } catch {
    return undefined;
  }

  const alg = header?.alg;
  let session: Session | undefined;
  if (alg === 'HS256') {
    session = await verifyHashSession(env, token);
  } else if (isTokenSigningAlgorithm(alg)) {
    session = await verifyTokenSession(env, token, alg, header.kid);
  }

  return session?.payload.aud === SUBSCRIBER_SESSION_AUDIENCE ? session.payload : undefined;
}
