import jwt from '@tsndr/cloudflare-worker-jwt';
import type { Context, Next } from 'hono';
import {
  checkSession,
  SUBSCRIBER_TOKEN_REQUIRED,
  SUBSCRIBER_TOKENS_REQUIREMENT_UNAVAILABLE,
  type TOKEN_AUTH_METHOD,
} from '../subscriber-tokens';

// Other tokens signed with JWT_SECRET, such as Community dashboard user tokens, carry no audience
const SUBSCRIBER_SESSION_AUDIENCE = 'widget_user';

let cachedKey: { secret: string; key: Promise<CryptoKey> } | undefined;

// The library imports a string secret byte-per-char, which breaks for a non-ASCII JWT_SECRET the API encodes as UTF-8
function getVerifyKey(secret: string): Promise<CryptoKey> {
  if (cachedKey?.secret !== secret) {
    cachedKey = {
      secret,
      key: crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
        'verify',
      ]),
    };
  }

  return cachedKey.key;
}

interface ISubscriberSessionPayload {
  _id?: string;
  subscriberId?: string;
  organizationId?: string;
  environmentId?: string;
  contextKeys?: string[];
  authMethod?: typeof TOKEN_AUTH_METHOD;
}

export async function authenticateJWT(context: Context, next: Next) {
  const token = context.req.query('token');

  if (!token) {
    return context.json({ error: 'Unauthorized: Missing token query parameter' }, 401);
  }

  try {
    // verify() throws instead of returning undefined when the token cannot be decoded
    const verified = await jwt
      .verify<ISubscriberSessionPayload>(token, await getVerifyKey(context.env.JWT_SECRET))
      .catch(() => undefined);
    if (!verified) {
      return context.json({ error: 'Unauthorized: Invalid JWT token' }, 401);
    }

    const userPayload = verified.payload;
    if (!userPayload || userPayload.aud !== SUBSCRIBER_SESSION_AUDIENCE) {
      return context.json({ error: 'Unauthorized: Invalid JWT payload' }, 401);
    }

    const { _id: userId, subscriberId, organizationId, environmentId, contextKeys } = userPayload;

    if (!userId || !subscriberId || !organizationId || !environmentId) {
      return context.json({ error: 'Unauthorized: Missing required user information in JWT' }, 401);
    }

    const check = await checkSession(context.env, { authMethod: userPayload.authMethod, environmentId, token });

    if (check === 'token_required') {
      return context.json(SUBSCRIBER_TOKEN_REQUIRED, 401);
    }

    if (check === 'requirement_unavailable') {
      return context.json(SUBSCRIBER_TOKENS_REQUIREMENT_UNAVAILABLE, 503, { 'Retry-After': '5' });
    }

    // Store user info in context
    context.set('userPayload', userPayload);
    context.set('userId', userId);
    context.set('subscriberId', subscriberId);
    context.set('organizationId', organizationId);
    context.set('environmentId', environmentId);
    context.set('contextKeys', contextKeys);

    await next();
  } catch (error) {
    console.error('JWT verification failed:', error);

    return context.json({ error: 'Unauthorized: JWT verification failed' }, 401);
  }
}
