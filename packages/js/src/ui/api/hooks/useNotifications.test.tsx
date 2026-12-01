import { onCleanup } from 'solid-js';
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

const createJwt = (claims: Record<string, unknown>) =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

const subscriberOf = (token: string) => JSON.parse(atob(token.split('.')[1])).subscriberId as string;

const signedOut = new Set<string>();
let listsFail = false;
const serverInbox = new Map<string, string[]>();
let heldList: { promise: Promise<void>; release: () => void } | undefined;
const holdLists = () => {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  heldList = { promise, release };
};
const inboxOf = (subscriberId: string) => serverInbox.get(subscriberId) ?? [`${subscriberId}_notification`];

const fakeFetch = vi.fn(async (url: string, init: RequestInit) => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;
  if (url.includes('/inbox/session')) {
    const { subscriberToken } = JSON.parse(init.body as string) as { subscriberToken: string };
    const subscriberId = subscriberToken.replace('login:', '');

    return json(200, { data: { token: createJwt({ subscriberId }), contextKeys: [] } });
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

  const readMatch = url.match(/\/notifications\/([^/]+)\/read$/);
  if (readMatch) {
    return json(200, { data: { id: readMatch[1], isRead: true } });
  }

  const inbox = inboxOf(caller);
  await heldList?.promise;
  if (listsFail) {
    return json(500, { statusCode: 500, message: 'Internal Server Error' });
  }

  return json(200, { data: inbox.map((id) => ({ id })), hasMore: false, filter: {} });
});

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => {
  signedOut.clear();
  listsFail = false;
  serverInbox.clear();
  heldList = undefined;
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

const mountInbox = ({ withCounts }: { withCounts: boolean }) => {
  const novu = new Novu({
    applicationIdentifier: 'app',
    getToken: async () => 'login:alice',
    socketOptions: { minReconnectionDelay: 10, maxReconnectionDelay: 20 },
  });
  let list: () => Notification[] = () => [];
  let unreadTotal: () => number = () => 0;
  let loading: () => boolean = () => true;
  const Inbox = () => {
    if (withCounts) {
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
    }
    const { data, initialLoading } = useNotificationsInfiniteScroll({ options: () => ({ limit: 10 }) });
    list = data;
    loading = initialLoading;

    return null;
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
    novu,
    shown: () => list().map((notification) => notification.id),
    shownWithRead: () => list().map(({ id, isRead }) => ({ id, isRead: Boolean(isRead) })),
    unreadTotal: () => unreadTotal(),
    loading: () => loading(),
    unmount: async () => {
      dispose();
      await novu.socket.disconnect();
    },
  };
};

describe('the Inbox after the socket was down', () => {
  it('shows a notification sent while the socket was down, in the list and the unread count, without a reload', async () => {
    const inbox = mountInbox({ withCounts: true });
    await wait();
    expect(inbox.shown()).toEqual(['alice_notification']);
    expect(inbox.unreadTotal()).toBe(1);

    serverInbox.set('alice', ['alice_sent_while_down', 'alice_notification']);
    holdLists();
    FakeWebSocket.instances[0].drop();
    await wait();

    expect(FakeWebSocket.instances.filter((ws) => ws.readyState === FakeWebSocket.OPEN)).toHaveLength(1);
    expect({ shown: inbox.shown(), loading: inbox.loading() }).toEqual({
      shown: ['alice_notification'],
      loading: false,
    });

    heldList?.release();
    await wait();

    expect(inbox.shown()).toEqual(['alice_sent_while_down', 'alice_notification']);
    expect(inbox.unreadTotal()).toBe(2);
    await inbox.unmount();
  });
  it('keeps showing the notifications it had when the reload after the reconnect fails', async () => {
    const inbox = mountInbox({ withCounts: false });
    await inbox.novu.socket.connect();
    await wait();
    expect(inbox.shown()).toEqual(['alice_notification']);

    listsFail = true;
    FakeWebSocket.instances[0].drop();
    await wait();

    expect(FakeWebSocket.instances.filter((ws) => ws.readyState === FakeWebSocket.OPEN)).toHaveLength(1);
    expect(inbox.shown()).toEqual(['alice_notification']);
    await inbox.unmount();
  });
  it('marks a notification read in the list it kept after the reload after the reconnect failed', async () => {
    const inbox = mountInbox({ withCounts: true });
    await inbox.novu.socket.connect();
    await wait();
    expect(inbox.shownWithRead()).toEqual([{ id: 'alice_notification', isRead: false }]);

    listsFail = true;
    FakeWebSocket.instances[0].drop();
    await wait();
    expect(inbox.shownWithRead()).toEqual([{ id: 'alice_notification', isRead: false }]);

    await inbox.novu.notifications.read({ notificationId: 'alice_notification' });
    await wait();

    expect(inbox.shownWithRead()).toEqual([{ id: 'alice_notification', isRead: true }]);
    await inbox.unmount();
  });
  it('does not bring back a list requested before the reconnect when a notification is read afterwards', async () => {
    holdLists();
    const releaseFirstLoad = heldList?.release;
    const inbox = mountInbox({ withCounts: false });
    await inbox.novu.socket.connect();
    await wait();

    heldList = undefined;
    serverInbox.set('alice', ['alice_sent_while_down', 'alice_notification']);
    FakeWebSocket.instances[0].drop();
    await wait();
    expect(inbox.shown()).toEqual(['alice_sent_while_down', 'alice_notification']);

    releaseFirstLoad?.();
    await wait();
    await inbox.novu.notifications.read({ notificationId: 'alice_notification' });
    await wait();

    expect(inbox.shown()).toEqual(['alice_sent_while_down', 'alice_notification']);
    await inbox.unmount();
  });
});
