import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InboxService } from '../api';
import { NovuEventEmitter } from '../event-emitter';
import { Notification } from '../notifications';
import type { Session } from '../types';
import { PartySocketClient } from './party-socket';

class FakeWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  CONNECTING = 0;
  OPEN = 1;
  CLOSING = 2;
  CLOSED = 3;
  readyState = FakeWebSocket.CONNECTING;
  binaryType = 'blob';
  url: string;
  protocols: string[];

  constructor(url: string, protocols?: string | string[]) {
    super();
    this.url = url;
    this.protocols = typeof protocols === 'string' ? [protocols] : (protocols ?? []);
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    }, 0);
  }

  send() {}

  close(code = 1000, reason = '') {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    setTimeout(() => this.dispatchEvent(Object.assign(new Event('close'), { code, reason, wasClean: true })), 0);
  }

  /** Simulates the server dropping the connection. */
  drop() {
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '', wasClean: false }));
  }
}

const openSockets = () => FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED);
const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const createClient = (socketOptions: Record<string, unknown> = {}, socketUrl = 'wss://socket.test') => {
  const emitter = new NovuEventEmitter();
  const client = new PartySocketClient({
    socketUrl,
    socketOptions: { minReconnectionDelay: 10, maxReconnectionDelay: 20, ...socketOptions },
    inboxServiceInstance: new InboxService(),
    eventEmitterInstance: emitter,
  });
  emitter.emit('session.initialize.resolved', {
    args: { applicationIdentifier: 'app', subscriber: { subscriberId: 'user_1' } },
    data: { token: 'token-1' } as Session,
  });

  return { client, emitter };
};

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PartySocketClient', () => {
  it.each([
    { socketUrl: 'wss://socket.test', query: {} },
    { socketUrl: 'wss://socket.test/?region=eu', query: { region: 'eu' } },
  ])(
    'connects to $socketUrl offering the session as a subprotocol, with no token in the URL',
    async ({ socketUrl, query }) => {
      const { client, emitter } = createClient({}, socketUrl);
      const connected = vi.fn();
      emitter.on('socket.connect.resolved', connected);

      await client.connect();
      await wait();

      const sockets = openSockets();
      const urls = sockets.map((ws) => new URL(ws.url));
      expect(urls.map((url) => url.host)).toEqual(['socket.test']);
      expect(Object.fromEntries(urls[0].searchParams)).toEqual(query);
      expect(sockets[0].protocols).toEqual(['novu.v1', 'novu.session.token-1']);
      expect(connected).toHaveBeenCalledWith({ args: { socketUrl } });

      await client.disconnect();
    }
  );

  it.each(['notification_archived', 'notification_deleted'] as const)(
    'connects for %s and emits the ids of the notifications',
    async (event) => {
      const { client, emitter } = createClient();
      const listener = vi.fn();
      emitter.on(`notifications.${event}`, listener);
      expect(client.isSocketEvent(`notifications.${event}`)).toBe(true);

      await client.connect();
      await wait();
      openSockets()[0].dispatchEvent(
        new MessageEvent('message', { data: JSON.stringify({ event, data: { notificationIds: ['1', '2'] } }) })
      );

      expect(listener.mock.calls).toEqual([[{ result: { notificationIds: ['1', '2'] } }]]);
      await client.disconnect();
    }
  );

  it('connects for notification_updated and emits the change with the notification', async () => {
    const { client, emitter } = createClient();
    const listener = vi.fn();
    emitter.on('notifications.notification_updated', listener);
    expect(client.isSocketEvent('notifications.notification_updated')).toBe(true);

    await client.connect();
    await wait();
    const change = { notificationIds: ['1'], changes: { isSnoozed: false } };
    for (const data of [change, { ...change, notification: { id: '1', isSnoozed: false } }]) {
      openSockets()[0].dispatchEvent(
        new MessageEvent('message', { data: JSON.stringify({ event: 'notification_updated', data }) })
      );
    }

    const [bulk, single] = listener.mock.calls.map(([{ result }]) => result);
    expect(bulk).toEqual(change);
    expect(single).toMatchObject({ ...change, notification: { id: '1' } });
    expect(single.notification).toBeInstanceOf(Notification);
    await client.disconnect();
  });

  it('provides the MessageEvent that partysocket builds messages with on React Native, whose Hermes has none', async () => {
    vi.stubGlobal('MessageEvent', undefined);
    const { client, emitter } = createClient();
    const unseenCounts: number[] = [];
    emitter.on('notifications.unseen_count_changed', ({ result }) => unseenCounts.push(result));

    await client.connect();
    await wait();
    // partysocket 1.3 re-dispatches every message on React Native as `new MessageEvent(type, event)`; the monorepo's
    // partysocket predates that path, so the message is built here the same way.
    const socket = openSockets()[0];
    socket.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ event: 'unseen_count_changed', data: { unseenCount: 2 } }),
      })
    );

    expect(unseenCounts).toEqual([2]);

    await client.disconnect();
  });

  it('reconnects the same socket after a drop instead of opening a second one', async () => {
    const { client, emitter } = createClient();
    const disconnected = vi.fn();
    emitter.on('socket.disconnect.resolved', disconnected);

    await client.connect();
    await wait();
    openSockets()[0].drop();

    // A new subscriber while the socket is reconnecting
    await client.connect();
    await wait();

    expect(disconnected).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(openSockets()).toHaveLength(1);

    await client.disconnect();
  });

  it('stops reconnecting when disconnected after a drop', async () => {
    const { client } = createClient();

    await client.connect();
    await wait();
    openSockets()[0].drop();

    await client.disconnect();
    await wait();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(openSockets()).toHaveLength(0);
  });

  it('reports one disconnect when disconnected while reconnecting after a drop', async () => {
    const { client, emitter } = createClient();
    const disconnected = vi.fn();
    emitter.on('socket.disconnect.resolved', disconnected);

    await client.connect();
    await wait();
    openSockets()[0].drop();
    await client.disconnect();

    expect(disconnected).toHaveBeenCalledTimes(1);
  });

  it('keeps a socket whose last allowed retry is still scheduled', async () => {
    const { client } = createClient({ maxRetries: 2 });

    await client.connect();
    await wait();
    openSockets()[0].drop();
    await wait();
    // This drop schedules the second and last allowed retry, which waits out its backoff
    openSockets()[0].drop();

    await client.connect();
    expect(FakeWebSocket.instances).toHaveLength(2);

    await wait();
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(openSockets()).toHaveLength(1);

    await client.disconnect();
  });

  it('restarts a socket that used up a caller-provided maxRetries, and reports it as a reconnect', async () => {
    const { client, emitter } = createClient({ maxRetries: 1 });
    const reconnected = vi.fn();
    emitter.on('socket.reconnect.resolved', reconnected);

    await client.connect();
    await wait();
    openSockets()[0].drop();
    await wait();
    openSockets()[0].drop();
    await wait();

    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(openSockets()).toHaveLength(0);

    expect(reconnected).toHaveBeenCalledTimes(1);

    await client.connect();
    await wait();

    expect(openSockets()).toHaveLength(1);
    expect(reconnected).toHaveBeenCalledTimes(2);

    await client.disconnect();
  });
});
