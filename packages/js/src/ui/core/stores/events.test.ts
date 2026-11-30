import { createRoot } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Novu } from '../../../novu';
import type { UnreadCount } from '../../../types';
import { subscribeToSocketReconnect } from '../../internal/socketReconnect';
import { createWebSocketEventEffect } from './events';

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const createJwt = (claims: Record<string, unknown>) =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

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

  constructor(url: string) {
    super();
    this.url = url;
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    }, 0);
  }

  send() {}

  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }

  drop() {
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '', wasClean: false }));
  }
}

const createLockManager = () => {
  const queues = new Map<string, Array<() => void>>();

  const runNext = (name: string) => {
    queues.get(name)?.[0]?.();
  };

  return {
    request(name: string, callback: () => Promise<void>) {
      const queue = queues.get(name) ?? [];
      queues.set(name, queue);
      const grant = () => {
        void callback().finally(() => {
          queue.shift();
          runNext(name);
        });
      };
      queue.push(grant);
      if (queue.length === 1) grant();

      return Promise.resolve();
    },
  };
};

const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
  if (url.includes('/inbox/session')) {
    const { subscriberToken } = JSON.parse(init.body as string) as { subscriberToken: string };
    const { subscriberId, contextKeys } = JSON.parse(subscriberToken.replace('login:', '')) as {
      subscriberId: string;
      contextKeys: string[];
    };

    return json({ data: { token: createJwt({ subscriberId, contextKeys }), contextKeys } });
  }

  return json({ data: [], hasMore: false, filter: {} });
});

const signInAs = (subscriberId: string, contextKeys: string[] = []) =>
  new Novu({
    applicationIdentifier: 'app',
    getToken: async () => `login:${JSON.stringify({ subscriberId, contextKeys })}`,
    useCache: false,
    socketOptions: { minReconnectionDelay: 10, maxReconnectionDelay: 20 },
  });

const dispatchUnreadCount = (socket: FakeWebSocket | undefined, total: number) => {
  socket?.dispatchEvent(
    new MessageEvent('message', {
      data: JSON.stringify({ event: 'unread_count_changed', data: { counts: { total, severity: {} } } }),
    })
  );
};

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const listen = (novu: Novu) => {
  const received: Array<UnreadCount> = [];
  const dispose = createRoot((dispose) => {
    createWebSocketEventEffect(
      () => novu,
      'notifications.unread_count_changed',
      ({ result }) => {
        received.push(result);
      }
    );

    return dispose;
  });

  return { received, dispose };
};

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('fetch', fakeFetch);
  Object.defineProperty(navigator, 'locks', { value: createLockManager(), configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'locks');
});

describe('websocket events across tabs signed in with a token source', () => {
  it.each([
    { pair: 'two subscribers', first: ['alice', []], second: ['bob', []] },
    { pair: 'two identities that read alike when joined', first: ['alice:c=x', ['y']], second: ['alice', ['x:c=y']] },
  ] as Array<{ pair: string; first: [string, string[]]; second: [string, string[]] }>)(
    'keeps the counts of $pair apart in one browser',
    async ({ first, second }) => {
      const firstTab = listen(signInAs(...first));
      await wait();
      const secondTab = listen(signInAs(...second));
      await wait();

      dispatchUnreadCount(FakeWebSocket.instances[0], 3);
      dispatchUnreadCount(FakeWebSocket.instances[1], 7);
      await wait();

      expect(firstTab.received.map((count) => count.total)).toEqual([3]);
      expect(secondTab.received.map((count) => count.total)).toEqual([7]);

      firstTab.dispose();
      secondTab.dispose();
    }
  );
});

describe('refetching after the socket reconnected', () => {
  const openSocket = () => FakeWebSocket.instances.find((ws) => ws.readyState === FakeWebSocket.OPEN);

  it('tells every consumer in every tab once when the tab holding the socket reconnects', async () => {
    const ownerTab = signInAs('alice');
    const otherTab = signInAs('alice');
    const owner = listen(ownerTab);
    const other = listen(otherTab);
    await wait();
    expect(FakeWebSocket.instances).toHaveLength(1);
    const refetches = { list: 0, counts: 0, otherTab: 0 };
    const unsubscribe = [
      subscribeToSocketReconnect(ownerTab, () => refetches.list++),
      subscribeToSocketReconnect(ownerTab, () => refetches.counts++),
      subscribeToSocketReconnect(otherTab, () => refetches.otherTab++),
    ];

    openSocket()?.drop();
    await wait();

    expect(openSocket()).toBeDefined();
    expect(refetches).toEqual({ list: 1, counts: 1, otherTab: 1 });

    unsubscribe.forEach((off) => off());
    owner.dispose();
    other.dispose();
  });

  it('does not refetch on the first connect, nor when the socket is reopened for another subscriber', async () => {
    const novu = signInAs('alice');
    const onReconnect = vi.fn();
    let unsubscribe = () => {};
    const stopWaiting = novu.on('session.initialize.resolved', () => {
      unsubscribe = subscribeToSocketReconnect(novu, onReconnect);
      stopWaiting();
    });
    const tab = listen(novu);
    await wait();
    expect(openSocket()).toBeDefined();

    await novu.socket.disconnect();
    await novu.socket.connect();
    await wait();

    expect(openSocket()).toBeDefined();
    expect(onReconnect).not.toHaveBeenCalled();

    unsubscribe();
    tab.dispose();
  });
});
