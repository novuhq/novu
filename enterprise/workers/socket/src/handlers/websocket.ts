import type { Context } from 'hono';
import { offeredProtocols, SOCKET_PROTOCOL } from '../session';

function withoutSession(request: Request): { url: string; headers: Headers } {
  const url = new URL(request.url);
  url.searchParams.delete('token');
  const headers = new Headers(request.headers);
  const protocols = offeredProtocols(request).filter((protocol) => protocol === SOCKET_PROTOCOL);
  if (protocols.length) {
    headers.set('Sec-WebSocket-Protocol', protocols.join(', '));
  } else {
    headers.delete('Sec-WebSocket-Protocol');
  }

  return { url: url.toString(), headers };
}

export async function handleWebSocketUpgrade(context: Context) {
  const userId = context.get('userId');
  const subscriberId = context.get('subscriberId');
  const organizationId = context.get('organizationId');
  const environmentId = context.get('environmentId');
  const contextKeys = context.get('contextKeys') ?? [];

  const jwtToken: string = context.get('sessionToken');

  const roomId = `${environmentId}:${userId}`;

  // Apply EU jurisdiction if REGION is set to "eu"
  const region = context.env.REGION;
  const namespace = region === 'eu' ? context.env.WEBSOCKET_ROOM.jurisdiction('eu') : context.env.WEBSOCKET_ROOM;

  const id = namespace.idFromName(roomId);
  const stub = namespace.get(id);

  // Forward the request to the Durable Object with user info and JWT token
  const { url, headers } = withoutSession(context.req.raw);
  headers.set('X-User-Id', userId);
  headers.set('X-Subscriber-Id', subscriberId);
  headers.set('X-Organization-Id', organizationId);
  headers.set('X-Environment-Id', environmentId);
  headers.set('X-JWT-Token', jwtToken);
  headers.set('X-Context-Keys', JSON.stringify(contextKeys));
  const requestWithUserInfo = new Request(url, {
    method: context.req.method,
    headers,
    body: context.req.raw.body,
  });

  return stub.fetch(requestWithUserInfo);
}

// Send message handler - Protected by internal API key authentication
export async function handleSendMessage(context: Context) {
  try {
    const { userId, event, data, environmentId, contextKeys, subscriberTokensRequired } = await context.req.json();

    // Validate required fields
    if (!userId || !event) {
      return context.json({ error: 'Missing required fields: userId and event' }, 400);
    }

    if (!environmentId) {
      return context.json({ error: 'Missing required field: environmentId' }, 400);
    }

    // Validate field types
    if (typeof userId !== 'string' || typeof event !== 'string' || typeof environmentId !== 'string') {
      return context.json({ error: 'Invalid field types: userId, event, and environmentId must be strings' }, 400);
    }

    // Ensure contextKeys is always an array (default to empty array if not provided)
    const safeContextKeys = contextKeys ?? [];

    // Create room ID based on environment and user
    const roomId = `${environmentId}:${userId}`;

    console.log(
      `[Internal API] Routing message to room: ${roomId} for user: ${userId}, event: ${event}, contextKeys: ${JSON.stringify(safeContextKeys)}`
    );

    /*
     * Get the Durable Object instance for the appropriate room
     * Apply EU jurisdiction if REGION is set to "eu"
     */
    const region = context.env.REGION;
    const namespace = region === 'eu' ? context.env.WEBSOCKET_ROOM.jurisdiction('eu') : context.env.WEBSOCKET_ROOM;

    const id = namespace.idFromName(roomId);
    const stub = namespace.get(id);

    context.executionCtx.waitUntil(
      stub.sendToUser(userId, event, data, safeContextKeys, subscriberTokensRequired === true)
    );

    return context.json({ success: true, roomId, timestamp: new Date().toISOString() });
  } catch (error) {
    console.error('Error sending message:', error);

    return context.json({ error: 'Internal server error' }, 500);
  }
}
