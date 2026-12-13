import type { Context, Next } from 'hono';
import { readSessionToken, verifySession } from '../session';
import {
  checkSession,
  SUBSCRIBER_TOKEN_REQUIRED,
  SUBSCRIBER_TOKENS_REQUIREMENT_UNAVAILABLE,
} from '../subscriber-tokens';

export async function authenticateJWT(context: Context, next: Next) {
  const token = readSessionToken(context.req.raw);

  if (!token) {
    return context.json({ error: 'Unauthorized: Missing session token' }, 401);
  }

  try {
    const userPayload = await verifySession(context.env, token);
    if (!userPayload) {
      return context.json({ error: 'Unauthorized: Invalid JWT token' }, 401);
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

    context.set('sessionToken', token);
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
