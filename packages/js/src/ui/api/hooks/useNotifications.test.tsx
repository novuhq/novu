import { createEffect, createSignal, onCleanup, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '../../../notifications';
import { Novu } from '../../../novu';
import type { NotificationFilter } from '../../../types';
import { NovuProvider } from '../../context';
import { createCountsStore, selectNewMessagesCount } from '../../core/stores/counts';
import { createInboxStore } from '../../core/stores/inbox';
import { FakeWebSocket } from '../../testing/fakes';
import { NotificationStatus, type Tab } from '../../types';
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

const notificationOf = (id: string) => ({
  id,
  createdAt: id,
  isRead: false,
  isSeen: false,
  isArchived: false,
  isSnoozed: false,
});

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;

const answer = async (url: string, init: RequestInit) => {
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

  const ids = inboxOf(caller);
  const [, actedOnId] = (init.method !== 'GET' && url.match(/\/inbox\/notifications\/(\w+)/)) || [];
  if (actedOnId) {
    await wait(20);
    serverInbox.set(
      caller,
      inboxOf(caller).filter((id) => id !== actedOnId)
    );

    return json(200, { data: { ...notificationOf(actedOnId), isArchived: true } });
  }

  const { searchParams } = new URL(url);
  const after = searchParams.get('after');
  if (after && !ids.includes(after)) {
    await wait(20);

    return json(400, { statusCode: 400, message: 'Invalid after id' });
  }
  const start = after ? ids.indexOf(after) + 1 : 0;
  const end = start + Number(searchParams.get('limit'));

  const isSnoozed = searchParams.get('snoozed') === 'true';
  const data = ids.slice(start, end).map((id) => ({ ...notificationOf(id), isSnoozed }));

  return json(200, { data, hasMore: ids.length > end, filter: {} });
};

const fakeFetch = vi.fn(answer);

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeIntersectionObserver {
  static active = new Set<FakeIntersectionObserver>();

  constructor(readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void) {}

  observe() {
    FakeIntersectionObserver.active.add(this);
  }

  unobserve() {
    FakeIntersectionObserver.active.delete(this);
  }

  disconnect() {
    FakeIntersectionObserver.active.delete(this);
  }
}

const scrollToEnd = () => {
  for (const observer of [...FakeIntersectionObserver.active]) {
    observer.callback([{ isIntersecting: true }]);
  }
};

beforeEach(() => {
  sessionLifetimeS = 600;
  signedOut.clear();
  serverInbox.clear();
  fakeFetch.mockImplementation(answer);
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('fetch', fakeFetch);
  FakeIntersectionObserver.active.clear();
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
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

const mountInbox = ({
  limit = 10,
  tabs = [],
  view = { archived: false, snoozed: false },
  status,
}: {
  limit?: number;
  tabs?: Tab[];
  view?: NotificationFilter;
  status?: NotificationStatus;
} = {}) => {
  const novu = new Novu({
    applicationIdentifier: 'app',
    getToken: async () => 'login:alice',
    socketOptions: { minReconnectionDelay: 10, maxReconnectionDelay: 20 },
  });
  const [open, setOpen] = createSignal(true);
  let list: () => Notification[] = () => [];
  let refilling: () => boolean = () => false;
  let unreadTotal: () => number = () => 0;
  let newCount: () => number = () => 0;
  const List = () => {
    const { data, end, setEl, isRefilling } = useNotificationsInfiniteScroll({
      options: () => ({ ...view, limit }),
    });
    list = data;
    refilling = isRefilling;

    return (
      <Show when={!end()}>
        <div ref={setEl} />
      </Show>
    );
  };
  const Inbox = () => {
    const inbox = createInboxStore({
      novu: () => novu,
      tabs: () => tabs,
      preferencesFilter: () => undefined,
      preferenceGroups: () => undefined,
      preferencesSort: () => undefined,
      routerPush: () => undefined,
      applicationIdentifier: () => 'app',
    });
    inbox.setLimit(limit);
    if (status) {
      inbox.setStatus(status);
    }
    createEffect(() => inbox.setIsOpened(open()));
    const counts = createCountsStore({ novu: () => novu, inbox });
    onCleanup(counts.activate());
    unreadTotal = () => counts.unreadCount().total;
    newCount = selectNewMessagesCount(counts, () => ({})).count;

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
    novu,
    /** The user archives these one after another, faster than the server answers. */
    archive: async (...ids: string[]) => {
      const archived = list().filter(({ id }) => ids.includes(id));
      await Promise.all(archived.map((notification) => notification.archive()));
      await wait();
    },
    shown: () => list().map((notification) => notification.id),
    isRefilling: () => refilling(),
    unread: () => list().flatMap(({ id, isRead }) => (isRead ? [] : [id])),
    unreadTotal: () => unreadTotal(),
    newCount: () => newCount(),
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

const receive = async (event: string, data: unknown) => {
  FakeWebSocket.instances[0].dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event, data }) }));
  await wait();
};

describe('the Inbox when the API or another client archives or deletes notifications', () => {
  it.each(['notification_archived', 'notification_deleted'])(
    'takes them off the open list on %s, without loading the list again',
    async (event) => {
      serverInbox.set('alice', ['3', '2', '1']);
      const inbox = mountInbox();
      await wait();
      expect(inbox.shown()).toEqual(['3', '2', '1']);
      fakeFetch.mockClear();

      await receive(event, { notificationIds: ['3', '1'] });

      expect(inbox.shown()).toEqual(['2']);
      expect(fakeFetch).not.toHaveBeenCalled();
      await inbox.unmount();
    }
  );

  it('takes them off the list of every tab, and leaves another list of the app alone', async () => {
    serverInbox.set('alice', ['2', '1']);
    const inbox = mountInbox({ tabs: [{ label: 'All' }, { label: 'News', filter: { tags: ['news'] } }] });
    await wait();
    const { notifications } = inbox.novu;
    const news = { archived: false, snoozed: false, tags: ['news'], limit: 10 };
    const unread = { read: false, limit: 10 };
    await Promise.all([notifications.list(news), notifications.list(unread)]);

    await receive('notification_archived', { notificationIds: ['2'] });

    expect(inbox.shown()).toEqual(['1']);
    expect(notifications.cache.getAll(news)?.notifications.map(({ id }) => id)).toEqual(['1']);
    expect(notifications.cache.getAll(unread)?.notifications.map(({ id }) => id)).toEqual(['2', '1']);
    await inbox.unmount();
  });

  it('takes them off the list of a closed Inbox', async () => {
    serverInbox.set('alice', ['2', '1']);
    const inbox = mountInbox();
    await wait();
    inbox.setOpen(false);

    await receive('notification_archived', { notificationIds: ['2'] });
    inbox.setOpen(true);
    await wait();

    expect(inbox.shown()).toEqual(['1']);
    await inbox.unmount();
  });

  it('shows the next notifications when every loaded one is gone', async () => {
    serverInbox.set('alice', ['3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    expect(inbox.shown()).toEqual(['3', '2']);

    serverInbox.set('alice', ['1']);
    await receive('notification_archived', { notificationIds: ['3', '2'] });

    expect(inbox.shown()).toEqual(['1']);
    await inbox.unmount();
  });

  it('shows an empty list when every loaded one is gone and the next ones can not be loaded', async () => {
    serverInbox.set('alice', ['3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();

    serverInbox.set('alice', ['1']);
    fakeFetch.mockImplementationOnce(async () => json(500, { statusCode: 500, message: 'Unavailable' }));
    await receive('notification_deleted', { notificationIds: ['3', '2'] });
    expect(inbox.shown()).toEqual([]);

    inbox.setOpen(false);
    inbox.setOpen(true);
    await wait();
    expect(inbox.shown()).toEqual(['1']);
    await inbox.unmount();
  });

  it('shows the next notifications when every one of the last page is gone', async () => {
    serverInbox.set('alice', ['6', '5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    scrollToEnd();
    await wait();
    expect(inbox.shown()).toEqual(['6', '5', '4', '3']);

    serverInbox.set('alice', ['6', '5', '2', '1']);
    await receive('notification_deleted', { notificationIds: ['4', '3'] });

    expect(inbox.shown()).toEqual(['6', '5', '2', '1']);
    await inbox.unmount();
  });

  it('does not bring one back with a page that was already on its way', async () => {
    serverInbox.set('alice', ['5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();

    fakeFetch.mockImplementationOnce(async (url, init) => {
      const response = await answer(url, init);
      await wait();

      return response;
    });
    scrollToEnd();
    await wait(10);
    serverInbox.set('alice', ['5', '4', '2', '1']);
    await receive('notification_deleted', { notificationIds: ['3'] });
    await wait();

    expect(inbox.shown()).toEqual(['5', '4', '2', '1']);
    await inbox.unmount();
  });

  it('keeps the list when the next page starts after a notification that was just deleted', async () => {
    serverInbox.set('alice', ['5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    expect(inbox.shown()).toEqual(['5', '4']);

    serverInbox.set('alice', ['5', '3', '2', '1']);
    scrollToEnd();
    await wait();
    expect(inbox.shown()).toEqual(['5', '4']);

    await receive('notification_deleted', { notificationIds: ['4'] });
    expect(inbox.shown()).toEqual(['5']);
    scrollToEnd();
    await wait();
    expect(inbox.shown()).toEqual(['5', '3', '2']);
    await inbox.unmount();
  });

  it('shows the next notifications when every loaded one goes while the next page is loading', async () => {
    serverInbox.set('alice', ['5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();

    serverInbox.set('alice', ['3', '2', '1']);
    scrollToEnd();
    await Promise.all([
      receive('notification_deleted', { notificationIds: ['5'] }),
      receive('notification_deleted', { notificationIds: ['4'] }),
    ]);
    expect(inbox.shown()).toEqual(['3', '2']);

    scrollToEnd();
    await wait();
    expect(inbox.shown()).toEqual(['3', '2', '1']);
    await inbox.unmount();
  });

  it('counts a new notification out of the "new notifications" banner', async () => {
    const inbox = mountInbox();
    await wait();
    const message = { _id: 'new', transactionId: 'tx', content: 'New', channel: 'in_app', cta: {}, severity: 'none' };
    await receive('notification_received', { message });
    await receive('notification_received', { message: { ...message, _id: 'newer' } });
    expect(inbox.newCount()).toBe(2);

    await receive('notification_deleted', { notificationIds: ['new'] });

    expect(inbox.newCount()).toBe(1);
    await inbox.unmount();
  });
});

describe('the Inbox when the user takes every loaded notification off the list', () => {
  const isList = (url: string) => new URL(url).pathname.endsWith('/inbox/notifications');
  const listRequests = () => fakeFetch.mock.calls.filter(([url]) => isList(url)).length;

  it('shows the next notifications, and none of the archived ones', async () => {
    serverInbox.set('alice', ['5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    expect(inbox.shown()).toEqual(['5', '4']);
    fakeFetch.mockClear();

    const archiving = inbox.archive('5', '4');
    expect([inbox.shown(), inbox.isRefilling()]).toEqual([[], true]);
    await archiving;

    expect([inbox.shown(), inbox.isRefilling()]).toEqual([['3', '2'], false]);
    expect(listRequests()).toBe(1);
    await inbox.unmount();
  });

  it('shows the next notifications when they were the last ones that it scrolled to', async () => {
    serverInbox.set('alice', ['6', '5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    scrollToEnd();
    await wait();
    expect(inbox.shown()).toEqual(['6', '5', '4', '3']);
    fakeFetch.mockClear();

    await inbox.archive('4', '3');

    expect(inbox.shown()).toEqual(['6', '5', '2', '1']);
    expect(listRequests()).toBe(1);
    await inbox.unmount();
  });

  it('shows the next notifications after it was scrolled down', async () => {
    serverInbox.set('alice', ['6', '5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    scrollToEnd();
    await wait();

    await inbox.archive('6', '5', '4', '3');

    expect(inbox.shown()).toEqual(['2', '1']);
    await inbox.unmount();
  });

  it('shows the next notifications when it was closed meanwhile', async () => {
    serverInbox.set('alice', ['5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();

    const archiving = inbox.archive('5', '4');
    inbox.setOpen(false);
    await archiving;
    inbox.setOpen(true);
    await wait();

    expect(inbox.shown()).toEqual(['3', '2']);
    await inbox.unmount();
  });

  it('shares the next notifications with a list of the host app that has the same filter', async () => {
    serverInbox.set('alice', ['5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    let hostList: string[] | undefined;
    // `useNotifications` from `@novu/react` does this. It is shown before the Inbox opens, so it asks first.
    inbox.novu.on('notifications.list.updated', async ({ data: { notifications, hasMore } }) => {
      if (hasMore && notifications.length === 0) {
        const { data } = await inbox.novu.notifications.list({ archived: false, snoozed: false, limit: 2 });
        hostList = data?.notifications.map(({ id }) => id);
      }
    });
    inbox.setOpen(false);
    inbox.setOpen(true);
    await wait();
    fakeFetch.mockClear();

    await inbox.archive('5');
    await inbox.archive('4');

    expect(inbox.shown()).toEqual(['3', '2']);
    expect(hostList).toEqual(['3', '2']);
    expect(listRequests()).toBe(1);
    await inbox.unmount();
  });

  it('shows an empty list when the server has no more', async () => {
    serverInbox.set('alice', ['5', '4', '3']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    fakeFetch.mockClear();

    serverInbox.set('alice', ['5', '4']);
    await inbox.archive('5', '4');

    expect(inbox.shown()).toEqual([]);
    expect(listRequests()).toBe(1);
    await inbox.unmount();
  });

  it('asks only once when the server wrongly has more after an empty page', async () => {
    serverInbox.set('alice', ['5', '4', '3']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    fakeFetch.mockClear();

    fakeFetch.mockImplementation(async (url, init) =>
      isList(url) ? json(200, { data: [], hasMore: true, filter: {} }) : answer(url, init)
    );
    await inbox.archive('5', '4');

    expect(inbox.shown()).toEqual([]);
    expect(listRequests()).toBe(1);
    await inbox.unmount();
  });

  it('tries once when the next ones can not be loaded, and again when it is opened again', async () => {
    serverInbox.set('alice', ['5', '4', '3', '2', '1']);
    const inbox = mountInbox({ limit: 2 });
    await wait();
    fakeFetch.mockClear();

    fakeFetch.mockImplementation(async (url, init) =>
      isList(url) ? json(500, { statusCode: 500, message: 'Unavailable' }) : answer(url, init)
    );
    await inbox.archive('5', '4');
    expect([inbox.shown(), inbox.isRefilling()]).toEqual([[], false]);
    expect(listRequests()).toBe(1);

    fakeFetch.mockImplementation(answer);
    inbox.setOpen(false);
    inbox.setOpen(true);
    await wait();
    expect(inbox.shown()).toEqual(['3', '2']);
    await inbox.unmount();
  });
});

describe('the Inbox when the API or another client changes the status of notifications', () => {
  const update = (id: string, changes: Record<string, unknown>) =>
    receive('notification_updated', {
      notificationIds: [id],
      changes,
      notification: { ...notificationOf(id), ...changes },
    });

  it('shows the change in the open list, without loading the list again', async () => {
    serverInbox.set('alice', ['3', '2', '1']);
    const inbox = mountInbox();
    await wait();
    fakeFetch.mockClear();

    await update('2', { isSeen: true, isRead: true });
    expect(inbox.unread()).toEqual(['3', '1']);
    await update('2', { isRead: false });
    expect(inbox.unread()).toEqual(['3', '2', '1']);
    await update('2', { isSnoozed: true });
    expect(inbox.shown()).toEqual(['3', '1']);
    await update('2', { isSnoozed: false });
    expect(inbox.shown()).toEqual(['3', '2', '1']);
    await receive('notification_updated', { notificationIds: ['3', '2', '1'], changes: { isRead: true } });
    expect(inbox.unread()).toEqual([]);

    expect(inbox.shown()).toEqual(['3', '2', '1']);
    expect(fakeFetch).not.toHaveBeenCalled();
    await inbox.unmount();
  });

  it('shows the change when the closed Inbox is opened again', async () => {
    serverInbox.set('alice', ['3', '2', '1']);
    const inbox = mountInbox();
    await wait();
    inbox.setOpen(false);

    await update('3', { isRead: true });
    await update('2', { isSnoozed: true });
    inbox.setOpen(true);
    await wait();

    expect([inbox.shown(), inbox.unread()]).toEqual([['3', '1'], ['1']]);
    await inbox.unmount();
  });

  it('loads the Archived view once more when "archive all" brings many in, also with several tabs', async () => {
    serverInbox.set('alice', ['3', '1']);
    const inbox = mountInbox({
      view: { archived: true },
      status: NotificationStatus.ARCHIVED,
      tabs: [{ label: 'All' }, { label: 'News', filter: { tags: ['news'] } }],
    });
    await wait();
    expect(inbox.shown()).toEqual(['3', '1']);
    fakeFetch.mockClear();

    serverInbox.set('alice', ['4', '3', '2', '1']);
    await receive('notification_archived', { notificationIds: ['4', '2'] });

    expect(inbox.shown()).toEqual(['4', '3', '2', '1']);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    await inbox.unmount();
  });

  it('loads the next page when a list that was at its end gets more than one request brings', async () => {
    serverInbox.set('alice', []);
    const inbox = mountInbox({ view: { archived: true }, status: NotificationStatus.ARCHIVED });
    await wait();
    expect(inbox.shown()).toEqual([]);

    const ids = Array.from({ length: 120 }, (_, index) => String(120 - index));
    serverInbox.set('alice', ids);
    await receive('notification_archived', { notificationIds: ids });
    expect(inbox.shown()).toEqual(ids.slice(0, 100));

    scrollToEnd();
    await wait();

    expect(inbox.shown()).toEqual(ids.slice(0, 110));
    await inbox.unmount();
  });

  it('takes a notification off the Snoozed view when its snooze ends', async () => {
    serverInbox.set('alice', ['2', '1']);
    const inbox = mountInbox({ view: { snoozed: true }, status: NotificationStatus.SNOOZED });
    await wait();

    const message = { _id: '2', transactionId: 'tx', content: 'Back', channel: 'in_app', cta: {}, severity: 'none' };
    await receive('notification_received', { message });

    expect(inbox.shown()).toEqual(['1']);
    await inbox.unmount();
  });

  it('counts a snoozed notification out of the "new notifications" banner, and keeps a read one', async () => {
    const inbox = mountInbox();
    await wait();
    const message = { transactionId: 'tx', content: 'New', channel: 'in_app', cta: {}, severity: 'none' };
    await receive('notification_received', { message: { ...message, _id: 'new' } });
    await receive('notification_received', { message: { ...message, _id: 'newer' } });

    await update('new', { isRead: true });
    expect(inbox.newCount()).toBe(2);
    await update('newer', { isSnoozed: true });
    expect(inbox.newCount()).toBe(1);
    await inbox.unmount();
  });
});
