import { createSignal, onCleanup, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '../../../notifications';
import { Novu } from '../../../novu';
import { NovuProvider } from '../../context';
import { createCountsStore } from '../../core/stores/counts';
import { createInboxStore } from '../../core/stores/inbox';
import { FakeWebSocket } from '../../testing/fakes';
import { useNotificationsInfiniteScroll } from './useNotifications';

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let sessionLifetimeS = 600;
const createJwt = (claims: Record<string, unknown>) =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + sessionLifetimeS })}.sig`;

const subscriberOf = (token: string) => JSON.parse(atob(token.split('.')[1])).subscriberId as string;

const signedOut = new Set<string>();
const serverInbox = new Map<string, string[]>();
const inboxOf = (subscriberId: string) => serverInbox.get(subscriberId) ?? [`${subscriberId}_notification`];

const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;
  if (url.includes('/inbox/session')) {
    const { subscriberToken } = JSON.parse(init.body as string) as { subscriberToken: string };
    const subscriberId = subscriberToken.replace('login:', '');

    return json(200, {
      data: {
        token: createJwt({ subscriberId }),
        contextKeys: [],
        unreadCount: { total: inboxOf(subscriberId).length, severity: {} },
      },
    });
  }
  const caller = subscriberOf((init.headers as Record<string, string>).Authorization.replace('Bearer ', ''));
  if (signedOut.has(caller)) {
    return json(401, { statusCode: 401, message: 'Unauthorized' });
  }
  if (url.includes('/notifications/count')) {
    const filters = JSON.parse(new URL(url).searchParams.get('filters') ?? '[]') as Array<{ severity?: string }>;

    return json(200, {
      data: filters.map((filter) => ({ filter, count: filter.severity === 'none' ? inboxOf(caller).length : 0 })),
    });
  }

  return json(200, { data: inboxOf(caller).map((id) => ({ id })), hasMore: false, filter: {} });
});

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  sessionLifetimeS = 600;
  signedOut.clear();
  serverInbox.clear();
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('fetch', fakeFetch);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('the Inbox notification list', () => {
  it('shows the notifications of the user a renewal signed in, not of the one before', async () => {
    let user = 'alice';
    const novu = new Novu({ applicationIdentifier: 'app', getToken: async () => `login:${user}`, useCache: false });
    let shown: () => string[] = () => [];
    const List = () => {
      const { data } = useNotificationsInfiniteScroll({ options: () => ({ limit: 10 }) });
      shown = () => data().map((notification) => notification.id);

      return null;
    };
    const mountPoint = document.createElement('div');
    document.body.appendChild(mountPoint);
    const dispose = render(
      () => (
        <NovuProvider novu={() => novu}>
          <List />
        </NovuProvider>
      ),
      mountPoint
    );
    await wait();
    expect(shown()).toEqual(['alice_notification']);

    user = 'bob';
    signedOut.add('alice');
    await novu.notifications.count({});
    await wait();

    expect(novu.subscriberId).toBe('bob');
    expect(shown()).toEqual(['bob_notification']);
    dispose();
  });
});

const mountInbox = () => {
  const novu = new Novu({
    applicationIdentifier: 'app',
    getToken: async () => 'login:alice',
    socketOptions: { minReconnectionDelay: 10, maxReconnectionDelay: 20 },
  });
  const [open, setOpen] = createSignal(true);
  let list: () => Notification[] = () => [];
  let unreadTotal: () => number = () => 0;
  const List = () => {
    const { data } = useNotificationsInfiniteScroll({ options: () => ({ limit: 10 }) });
    list = data;

    return null;
  };
  const Inbox = () => {
    const inbox = createInboxStore({
      novu: () => novu,
      tabs: () => [],
      preferencesFilter: () => undefined,
      preferenceGroups: () => undefined,
      preferencesSort: () => undefined,
      routerPush: () => undefined,
      applicationIdentifier: () => 'app',
    });
    const counts = createCountsStore({ novu: () => novu, inbox });
    onCleanup(counts.activate());
    unreadTotal = () => counts.unreadCount().total;

    return (
      <Show when={open()}>
        <List />
      </Show>
    );
  };
  const mountPoint = document.createElement('div');
  document.body.appendChild(mountPoint);
  const dispose = render(
    () => (
      <NovuProvider novu={() => novu}>
        <Inbox />
      </NovuProvider>
    ),
    mountPoint
  );

  return {
    shown: () => list().map((notification) => notification.id),
    unreadTotal: () => unreadTotal(),
    setOpen,
    unmount: async () => {
      dispose();
      await novu.socket.disconnect();
    },
  };
};

const reconnectAfterDrop = async () => {
  FakeWebSocket.instances[0].drop();
  await wait();
  expect(FakeWebSocket.instances.filter((ws) => ws.readyState === FakeWebSocket.OPEN)).toHaveLength(1);
};

describe('the Inbox after the socket was down', () => {
  it('shows a notification sent while the socket was down, in the list and the unread count, without a reload', async () => {
    const inbox = mountInbox();
    await wait();
    expect(inbox.shown()).toEqual(['alice_notification']);
    expect(inbox.unreadTotal()).toBe(1);

    serverInbox.set('alice', ['alice_sent_while_down', 'alice_notification']);
    await reconnectAfterDrop();

    expect(inbox.shown()).toEqual(['alice_sent_while_down', 'alice_notification']);
    expect(inbox.unreadTotal()).toBe(2);
    await inbox.unmount();
  });
  it('shows a notification sent while the socket was down when the Inbox is opened after the reconnect', async () => {
    const inbox = mountInbox();
    await wait();
    expect(inbox.shown()).toEqual(['alice_notification']);
    inbox.setOpen(false);

    serverInbox.set('alice', ['alice_sent_while_down', 'alice_notification']);
    await reconnectAfterDrop();
    inbox.setOpen(true);
    await wait();

    expect(inbox.shown()).toEqual(['alice_sent_while_down', 'alice_notification']);
    await inbox.unmount();
  });
  it('shows a notification sent while the socket moved to a renewed session', async () => {
    sessionLifetimeS = 2;
    const inbox = mountInbox();
    await wait();
    expect(inbox.shown()).toEqual(['alice_notification']);
    const firstSocket = FakeWebSocket.instances[0];

    serverInbox.set('alice', ['alice_sent_during_handover', 'alice_notification']);
    await wait(2500);

    expect(firstSocket.readyState).toBe(FakeWebSocket.CLOSED);
    expect(inbox.shown()).toEqual(['alice_sent_during_handover', 'alice_notification']);
    expect(inbox.unreadTotal()).toBe(2);
    await inbox.unmount();
  });
});
