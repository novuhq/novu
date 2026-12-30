import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NovuProvider } from './NovuProvider';
import { type UseNotificationsProps, type UseNotificationsResult, useNotifications } from './useNotifications';

/** The ids of the unread notifications on the server, newest first. */
let unreadIds: string[] = [];
let listRequests: Array<{ after: string | null }> = [];
let isListDown = false;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const notificationOf = (id: string) => ({
  id,
  createdAt: id,
  isRead: false,
  isSeen: false,
  isArchived: false,
  isSnoozed: false,
});

const answer = async (url: URL, method: string) => {
  if (url.pathname.endsWith('/inbox/session')) {
    const claims = { subscriberId: 'alice', exp: Math.floor(Date.now() / 1000) + 600 };

    return { data: { token: `header.${btoa(JSON.stringify(claims))}.signature`, contextKeys: [] } };
  }
  if (method === 'GET') {
    const after = url.searchParams.get('after');
    const end = unreadIds.indexOf(after ?? '') + 1 + Number(url.searchParams.get('limit'));
    listRequests.push({ after });
    if (isListDown) {
      return undefined;
    }

    return {
      data: unreadIds.slice(unreadIds.indexOf(after ?? '') + 1, end).map(notificationOf),
      hasMore: unreadIds.length > end,
    };
  }

  // An action takes a while. A list request that does not wait for it still gets the notification.
  await wait(20);
  const [, id] = url.pathname.match(/\/inbox\/notifications\/(\d+)/) ?? [];
  unreadIds = id ? unreadIds.filter((unreadId) => unreadId !== id) : [];

  return { data: id && { ...notificationOf(id), isRead: true } };
};

const fakeFetch = async (input: string, init: RequestInit) => {
  const body = await answer(new URL(input), init.method ?? 'GET');

  return { ok: !!body, status: body ? 200 : 500, json: async () => body ?? { message: 'Unavailable' } };
};

const settle = () => act(() => wait(50));

const renderLists = async (...lists: UseNotificationsProps[]) => {
  const renders = lists.map((): UseNotificationsResult[] => []);
  const List = ({ index }: { index: number }) => {
    renders[index].push(useNotifications(lists[index]));

    return null;
  };
  render(
    <NovuProvider applicationIdentifier="app" subscriber="alice" realtime={false}>
      {lists.map((_, index) => (
        <List key={index} index={index} />
      ))}
    </NovuProvider>
  );
  await settle();

  return renders.map((listRenders) => {
    const list = () => listRenders[listRenders.length - 1];

    return { list, shown: () => list().notifications?.map(({ id }) => id), renders: listRenders };
  });
};

const renderList = async (props: UseNotificationsProps) => (await renderLists(props))[0];

beforeEach(() => {
  unreadIds = ['5', '4', '3', '2', '1'];
  listRequests = [];
  isListDown = false;
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a list whose loaded notifications the user takes off it', () => {
  it.each(['read', 'archive', 'delete'] as const)(
    'loads the next notifications after %s on every one, and is loading until they are there',
    async (action) => {
      const { list, shown, renders } = await renderList({ read: false, limit: 2 });
      expect(shown()).toEqual(['5', '4']);
      listRequests = [];

      await act(() => Promise.all(list().notifications?.map((notification) => notification[action]()) ?? []));
      await settle();

      expect(shown()).toEqual(['3', '2']);
      expect(list()).toMatchObject({ hasMore: true, isLoading: false, isFetching: false });
      expect(renders.filter(({ notifications, isLoading }) => notifications?.length === 0 && !isLoading)).toEqual([]);
      expect(listRequests).toEqual([{ after: null }]);
    }
  );

  it('shares the request for the next notifications with a list that has the same filter', async () => {
    const lists = await renderLists({ read: false, limit: 2 }, { read: false, limit: 2 });
    listRequests = [];

    await act(() => Promise.all(lists[0].list().notifications?.map((notification) => notification.read()) ?? []));
    await settle();

    for (const { list, shown, renders } of lists) {
      expect(shown()).toEqual(['3', '2']);
      expect(list()).toMatchObject({ hasMore: true, isLoading: false, isFetching: false });
      expect(renders.filter(({ notifications, isLoading }) => notifications?.length === 0 && !isLoading)).toEqual([]);
    }
    expect(listRequests).toEqual([{ after: null }]);
  });

  it('is empty at the end of the list', async () => {
    const { list, shown } = await renderList({ read: false, limit: 2 });

    await act(() => list().readAll());
    await settle();

    expect(shown()).toEqual([]);
    expect(list()).toMatchObject({ hasMore: false, isLoading: false, isFetching: false });
  });

  it('loads the page after the ones that are left with fetchMore', async () => {
    const { list, shown } = await renderList({ read: false, limit: 2 });
    await act(() => list().fetchMore());
    expect(shown()).toEqual(['5', '4', '3', '2']);
    listRequests = [];

    await act(() =>
      Promise.all(
        list()
          .notifications?.slice(2)
          .map((notification) => notification.read()) ?? []
      )
    );
    expect(shown()).toEqual(['5', '4']);
    await act(() => list().fetchMore());

    expect(shown()).toEqual(['5', '4', '1']);
    expect(list().hasMore).toBe(false);
    expect(listRequests).toEqual([{ after: '4' }]);
  });

  it('gives the error when the next ones can not be loaded, and loads them with fetchMore', async () => {
    const { list, shown } = await renderList({ read: false, limit: 2 });
    listRequests = [];

    isListDown = true;
    await act(() => Promise.all(list().notifications?.map((notification) => notification.read()) ?? []));
    await settle();
    expect(shown()).toEqual([]);
    expect(list()).toMatchObject({ hasMore: true, isLoading: false, error: { message: expect.any(String) } });
    expect(listRequests).toHaveLength(1);

    isListDown = false;
    await act(() => list().fetchMore());
    expect(shown()).toEqual(['3', '2']);
  });
});
