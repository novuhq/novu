/// <reference types="node" />
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Inbox } from '../components/Inbox';
import { Preferences } from '../components/Preferences';
import { NovuProvider, useNovu } from './NovuProvider';
import { useChannelConnection } from './useChannelConnection';
import { useChannelConnections } from './useChannelConnections';
import { useChannelEndpoint } from './useChannelEndpoint';
import { useChannelEndpoints } from './useChannelEndpoints';
import { useCounts } from './useCounts';
import { useCreateSubscription } from './useCreateSubscription';
import { type UseNotificationsProps, useNotifications } from './useNotifications';
import { usePreferences } from './usePreferences';
import { useSchedule } from './useSchedule';
import { useSubscription } from './useSubscription';
import { useSubscriptions } from './useSubscriptions';
import { useWebChat } from './useWebChat';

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
  bufferedAmount = 0;
  extensions = '';
  protocol = '';
  url: string;
  /** The session the SDK offers as the `novu.session.<jwt>` subprotocol, as the socket worker reads it. */
  token: string | null;

  constructor(url: string, protocols?: string | string[]) {
    super();
    this.url = url;
    const offered = ([] as string[]).concat(protocols ?? []);
    this.token = offered.find((p) => p.startsWith('novu.session.'))?.slice('novu.session.'.length) ?? null;
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.protocol = offered[0] ?? '';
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

  return {
    request(name: string, callback: () => Promise<void>) {
      const queue = queues.get(name) ?? [];
      queues.set(name, queue);
      const grant = () => {
        void callback().finally(() => {
          queue.shift();
          queue[0]?.();
        });
      };
      queue.push(grant);
      if (queue.length === 1) grant();

      return Promise.resolve();
    },
  };
};

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const createJwt = (claims: Record<string, unknown>) =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

const subscriberOf = (token: string) => JSON.parse(atob(token.split('.')[1])).subscriberId as string;

/** The default identifier the server stores, `buildDefaultSubscriptionIdentifier` with the flag it reads. */
const serverSubscriptionIdentifier = (topicKey: string, token: string) => {
  const { contextKeys } = JSON.parse(atob(token.split('.')[1])) as { contextKeys?: string[] };
  const context = server.contextPreferences && contextKeys?.length ? `:ctx_${[...contextKeys].sort().join(',')}` : '';

  return `tk_${topicKey}:si_${subscriberOf(token)}${context}`;
};

const tenantOf = (token: string) => JSON.parse(atob(token.split('.')[1])).tenant as string | undefined;

const TOKEN_ENDPOINT = '/api/novu-token';
const tokenEndpointBodies: unknown[] = [];
const requests: Array<{ url: string; subscriberId?: string }> = [];
const signedOut = new Set<string>();
/** The token endpoint answers 403 for these tenants. */
const refusedTenants = new Set<string>();
/**
 * A notifications list request of this subscriber (`dana@globex` with a tenant) waits for the test to release it.
 * A list with `read` or `after` is held under `<subscriber>?read=<value>` or `<subscriber>?after=<id>`.
 */
const heldLists = new Map<string, () => void>();
const listPages = new Map<string, string[][]>();
const newNotifications = new Map<string, string[]>();
const newNotificationsOf = (subscriberId?: string) => (subscriberId && newNotifications.get(subscriberId)) || [];
/** A preferences request with a token for this tenant waits for the test to release it. */
const heldPreferences = new Map<string, () => void>();
/** A subscription request of this subscriber (`dana@acme` with a tenant) waits for the test to release it. */
const heldSubscriptions = new Map<string, () => void>();
const heldSubscriptionLists = new Map<string, () => void>();
const createdSubscriptions = new Map<string, { id: string; identifier: string }>();
/** IS_CONTEXT_PREFERENCES_ENABLED: on in Cloud, off by default when self-hosted. */
const server = { contextPreferences: true };
/** Unread counts on top of the built-in ones, per subscriber. */
const extraUnread = new Map<string, number>();
/** Tab count requests (filters with tags) of these subscribers wait until the test calls the release function. */
const heldTabCounts = new Map<string, () => void>();
/** A channel endpoint or connection delete waits until the test calls the release function. */
const heldChannelDeletes = new Map<string, () => void>();
const heldChannelGets = new Map<string, () => void>();
/** A token route the test controls: who it signs in, its status, and how long it takes to answer. */
const AUTH_ROUTE = '/api/auth-token';
const authRoute = { user: 'alice', status: 200, delayMs: 0, hangs: false };

const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  if (url === AUTH_ROUTE) {
    if (authRoute.hangs) {
      const signal = init?.signal;

      return new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      );
    }
    await new Promise((resolve) => setTimeout(resolve, authRoute.delayMs));

    return authRoute.status === 200
      ? json({ token: `login:${authRoute.user}` })
      : { ok: false, status: authRoute.status, json: async () => ({ message: 'route failed' }) };
  }
  if (url === TOKEN_ENDPOINT) {
    const body = JSON.parse(String(init?.body)) as { context?: { tenant?: string } };
    tokenEndpointBodies.push(body);
    if (body.context?.tenant && refusedTenants.has(body.context.tenant)) {
      return { ok: false, status: 403, json: async () => ({ message: 'Forbidden' }) };
    }

    return json({ token: `login:dana@${body.context?.tenant}` });
  }
  if (url.includes('/inbox/session')) {
    const { subscriberToken, subscriber, context, contextHash } = JSON.parse(String(init?.body)) as {
      subscriberToken?: string;
      subscriber?: { subscriberId: string };
      context?: { tenant?: string };
      contextHash?: string;
    };
    if (contextHash && contextHash !== `hash_${context?.tenant}`) {
      return { ok: false, status: 400, json: async () => ({ statusCode: 400, message: 'Invalid context hash' }) };
    }
    const [subscriberId, tenant] =
      (subscriber?.subscriberId ?? subscriberToken?.replace('login:', ''))?.split('@') ?? [];
    const contextKeys = [`tenant:${tenant ?? context?.tenant ?? 'acme'}`];

    return json({
      data: {
        token: createJwt({ subscriberId, tenant, contextKeys }),
        contextKeys,
        unreadCount: { total: 0, severity: {} },
      },
    });
  }
  const bearer = ((init?.headers as Record<string, string> | undefined)?.Authorization ?? '').replace('Bearer ', '');
  const caller = bearer ? subscriberOf(bearer) : undefined;
  requests.push({ url, subscriberId: caller });
  const callerKey = tenantOf(bearer) ? `${caller}@${tenantOf(bearer)}` : caller;
  if (caller && (signedOut.has(caller) || signedOut.has(callerKey ?? ''))) {
    return { ok: false, status: 401, json: async () => ({ statusCode: 401, message: 'Unauthorized' }) };
  }
  if (url.includes('/notifications/count')) {
    const counts: Record<string, number> = { 'dana@acme': 5, bob: 2 };
    const tenant = tenantOf(bearer);
    const count =
      (counts[tenant ? `${caller}@${tenant}` : (caller ?? '')] ?? 0) +
      (extraUnread.get(caller ?? '') ?? 0) +
      newNotificationsOf(caller).length;
    const filters = JSON.parse(new URL(url, 'http://localhost').searchParams.get('filters') ?? '[]') as Array<{
      severity?: string;
      tags?: string[];
    }>;
    if (caller && heldTabCounts.has(caller) && filters.some((filter) => filter.tags?.length)) {
      await new Promise<void>((resolve) => heldTabCounts.set(caller, resolve));
    }

    // The Inbox bell asks once per severity; the whole count is in `none`.
    return json({
      data: filters.map((filter) => ({ count: !filter.severity || filter.severity === 'none' ? count : 0, filter })),
    });
  }
  const path = new URL(url, 'http://localhost').pathname;
  if (init?.method === 'DELETE' && path.includes('/inbox/channel-')) {
    const kind = path.includes('/inbox/channel-endpoints/') ? 'endpoint' : 'connection';
    if (heldChannelDeletes.has(kind)) {
      await new Promise<void>((resolve) => heldChannelDeletes.set(kind, resolve));
    }

    return { ok: true, status: 204, json: async () => undefined };
  }
  if (path.endsWith('/topics/news/subscriptions') && (init?.method ?? 'GET') === 'GET') {
    if (caller && heldSubscriptionLists.has(caller)) {
      await new Promise<void>((resolve) => heldSubscriptionLists.set(caller, resolve));
    }
    return json({ data: [{ id: `sub_${caller}`, identifier: `tk_news:si_${caller}` }] });
  }
  if (path.endsWith('/inbox/preferences/global')) {
    const hours = [{ start: '09:00 AM', end: `05:00 PM ${caller}` }];

    return json({
      data: {
        level: 'global',
        channels: {},
        schedule: { isEnabled: true, weeklySchedule: { monday: { isEnabled: true, hours } } },
      },
    });
  }
  if (path.endsWith('/inbox/channel-connections')) {
    return json({ data: [{ identifier: `conn_${caller}` }] });
  }
  if (path.includes('/inbox/channel-') && !path.endsWith('s') && heldChannelGets.has(path)) {
    await new Promise<void>((resolve) => heldChannelGets.set(path, resolve));
  }
  if (path.includes('/inbox/channel-connections/')) {
    return json({ data: { identifier: `conn_${caller}` } });
  }
  if (path.endsWith('/inbox/channel-endpoints')) {
    return json({ data: [{ identifier: `ep_${caller}` }] });
  }
  if (path.includes('/inbox/channel-endpoints/')) {
    return json({ data: { identifier: `ep_${caller}` } });
  }
  if (url.includes('/subscriptions/')) {
    const requested = decodeURIComponent(path.split('/').pop() ?? '');
    // With the flag off, the server strips the context the client puts in an identifier.
    const stored = createdSubscriptions.get(server.contextPreferences ? requested : requested.split(':ctx_')[0]);
    if (stored) {
      return json({ data: stored });
    }
    if (callerKey && heldSubscriptions.get(callerKey)) {
      await new Promise<void>((resolve) => heldSubscriptions.set(callerKey, resolve));
    }
    const tenant = tenantOf(bearer);
    if (tenant) {
      return json({ data: { id: `sub_${tenant}`, identifier: `tk_news:si_${caller}` } });
    }

    return json({ data: caller === 'bob' ? { id: 'sub_bob', identifier: 'tk_news:si_bob' } : null });
  }
  if (url.includes('/inbox/preferences')) {
    const tenant = tenantOf(bearer);
    if (tenant && heldPreferences.get(tenant)) {
      await new Promise<void>((resolve) => heldPreferences.set(tenant, resolve));
    }
    const workflow = tenant ? { identifier: `${tenant}_workflow` } : undefined;

    const global = { level: 'global', enabled: true, channels: { email: caller === 'bob' }, workflow };
    const template = tenant && {
      level: 'template',
      enabled: true,
      channels: { email: true },
      workflow: { id: `${tenant}_workflow`, identifier: `${tenant}_workflow`, name: `${tenant}_workflow` },
    };

    return json({ data: template ? [global, template] : [global] });
  }
  if (url.includes('/web-chat/conversations/') && url.includes('/events')) {
    return json({
      data: {
        events: [
          {
            version: 1,
            sequence: 1,
            timestamp: '2026-11-30T12:00:00.000Z',
            conversationId: 'conv_1',
            agentId: 'agent_1',
            runId: 'run_1',
            turnId: 'turn_1',
            event: {
              type: 'message',
              role: 'assistant',
              messageId: `m_${caller}`,
              content: { markdown: `${caller} private` },
            },
          },
        ],
        olderCursor: null,
      },
    });
  }
  if (url.includes('/inbox/notifications') && !url.includes('/count')) {
    const tenant = tenantOf(bearer);
    const params = new URL(url, 'http://localhost').searchParams;
    const read = params.get('read');
    const subscriberKey = tenant ? `${caller}@${tenant}` : caller;
    const after = params.get('after');
    const query = [read && `read=${read}`, after && `after=${after}`].filter(Boolean).join('&');
    const heldKey = query ? `${subscriberKey}?${query}` : subscriberKey;
    if (heldKey && heldLists.get(heldKey)) {
      await new Promise<void>((resolve) => heldLists.set(heldKey, resolve));
    }
    const pages = listPages.get(caller ?? '');
    if (pages) {
      const page = after ? pages.findIndex((ids) => ids.at(-1) === after) + 1 : 0;
      if (page < 0 || page >= pages.length) throw new Error(`no page after ${after}`);

      return json({
        data: pages[page].map((id) => ({
          id,
          createdAt: id,
          isArchived: false,
          isSnoozed: params.get('snoozed') === 'true',
        })),
        hasMore: page < pages.length - 1,
        filter: {},
      });
    }
    const prefix = `${tenant ? `${tenant}_` : ''}${caller}${read === 'true' ? '_read' : ''}`;
    const ids = [...newNotificationsOf(caller), `${prefix}_notification`];

    return json({ data: ids.map((id) => ({ id })), hasMore: false, filter: {} });
  }
  if (url.endsWith('/topics/news/subscriptions') && init?.method === 'POST') {
    const requested = (JSON.parse(String(init?.body)) as { identifier?: string }).identifier;
    const subscription = { id: 'sub_1', identifier: requested || serverSubscriptionIdentifier('news', bearer) };
    createdSubscriptions.set(subscription.identifier, subscription);

    return json({ data: subscription });
  }

  return json({ data: [], hasMore: false, filter: {} });
});

const flush = (ms = 50) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

const SignedInAs = ({ user, children }: { user: string; children: React.ReactNode }) => (
  <NovuProvider applicationIdentifier="app" getToken={async () => `login:${user}`}>
    {children}
  </NovuProvider>
);

beforeEach(() => {
  FakeWebSocket.instances = [];
  requests.length = 0;
  tokenEndpointBodies.length = 0;
  signedOut.clear();
  refusedTenants.clear();
  heldLists.clear();
  listPages.clear();
  newNotifications.clear();
  heldPreferences.clear();
  heldSubscriptions.clear();
  createdSubscriptions.clear();
  server.contextPreferences = true;
  heldSubscriptionLists.clear();
  extraUnread.clear();
  heldTabCounts.clear();
  heldChannelDeletes.clear();
  heldChannelGets.clear();
  Object.assign(authRoute, { user: 'alice', status: 200, delayMs: 0, hangs: false });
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
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Object.defineProperty(navigator, 'locks', { value: createLockManager(), configurable: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'locks');
});

describe('switching the context of a token source', () => {
  it("signs in to the new context with a new token, session and socket, and drops the old context's notifications", async () => {
    let state: { novu?: ReturnType<typeof useNovu>; notifications?: string[] } = {};
    const Probe = () => {
      const novu = useNovu();
      const { notifications } = useNotifications();
      state = { novu, notifications: notifications?.map((notification) => notification.id) };

      return null;
    };
    const App = ({ tenant }: { tenant: string }) => (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
        <Probe />
      </NovuProvider>
    );
    const view = render(<App tenant="acme" />);
    await flush();
    const acme = { novu: state.novu, socket: FakeWebSocket.instances.at(-1) };
    expect(state.notifications).toEqual(['acme_dana_notification']);

    view.rerender(<App tenant="globex" />);
    await flush();

    expect(tokenEndpointBodies).toEqual([{ context: { tenant: 'acme' } }, { context: { tenant: 'globex' } }]);
    expect(state.novu).toBe(acme.novu);
    expect(state.novu?.contextKey).toBe('tenant:globex');
    expect(state.notifications).toEqual(['globex_dana_notification']);
    expect(acme.socket?.readyState).toBe(FakeWebSocket.CLOSED);
    const openSockets = FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED);
    expect(openSockets.map((ws) => tenantOf(ws.token ?? ''))).toEqual(['globex']);
  });

  it("shows the token route's refusal instead of the old context's data", async () => {
    let state: { notifications?: string[]; notificationsError?: unknown; unread?: number } = {};
    const Probe = () => {
      const { notifications, error } = useNotifications();
      const { counts } = useCounts({ filters: [{ read: false }] });
      state = {
        notifications: notifications?.map((notification) => notification.id),
        notificationsError: error,
        unread: counts?.[0]?.count,
      };

      return null;
    };
    const App = ({ tenant }: { tenant: string }) => (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
        <Probe />
      </NovuProvider>
    );
    const view = render(<App tenant="acme" />);
    await flush();
    expect(state).toMatchObject({ notifications: ['acme_dana_notification'], unread: 5 });

    refusedTenants.add('initech');
    view.rerender(<App tenant="initech" />);
    await flush();

    expect(state.notifications).toBeUndefined();
    expect(state.unread).toBeUndefined();
    expect(state.notificationsError).toBeDefined();
  });

  it("does not show the old context's notifications while the new context's load", async () => {
    let state: { notifications?: string[]; isLoading?: boolean } = {};
    const Probe = () => {
      const { notifications, isLoading } = useNotifications();
      state = { notifications: notifications?.map((notification) => notification.id), isLoading };

      return null;
    };
    const App = ({ tenant }: { tenant: string }) => (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
        <Probe />
      </NovuProvider>
    );
    const view = render(<App tenant="acme" />);
    await flush();
    expect(state.notifications).toEqual(['acme_dana_notification']);

    heldLists.set('dana@globex', () => {});
    view.rerender(<App tenant="globex" />);
    await flush();

    expect(state).toEqual({ notifications: undefined, isLoading: true });

    await act(async () => {
      heldLists.get('dana@globex')?.();
    });
    await flush();

    expect(state).toEqual({ notifications: ['globex_dana_notification'], isLoading: false });
  });

  it("does not bring the old context's notifications back through a refetch saved before the switch", async () => {
    let state: { notifications?: string[]; refetch?: () => Promise<void> } = {};
    const Probe = () => {
      const { notifications, refetch } = useNotifications();
      state = { notifications: notifications?.map((notification) => notification.id), refetch };

      return null;
    };
    const App = ({ tenant }: { tenant: string }) => (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
        <Probe />
      </NovuProvider>
    );
    const view = render(<App tenant="acme" />);
    await flush();
    const acmeRefetch = state.refetch;

    view.rerender(<App tenant="globex" />);
    await flush();
    expect(state.notifications).toEqual(['globex_dana_notification']);
    await act(async () => {
      await acmeRefetch?.();
    });
    await flush();

    expect(state.notifications).toEqual(['globex_dana_notification']);
  });

  it('stays loaded when a refetch saved before the switch is called after it', async () => {
    let state: { notifications?: string[]; isLoading?: boolean; isFetching?: boolean; refetch?: () => Promise<void> } =
      {};
    const Probe = () => {
      const { notifications, isLoading, isFetching, refetch } = useNotifications();
      state = { notifications: notifications?.map((notification) => notification.id), isLoading, isFetching, refetch };

      return null;
    };
    const App = ({ tenant }: { tenant: string }) => (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
        <Probe />
      </NovuProvider>
    );
    const view = render(<App tenant="acme" />);
    await flush();
    const acmeRefetch = state.refetch;
    view.rerender(<App tenant="globex" />);
    await flush();

    await act(async () => {
      await acmeRefetch?.();
    });
    await flush();

    expect(state).toMatchObject({
      notifications: ['globex_dana_notification'],
      isLoading: false,
      isFetching: false,
    });
  });

  it('shows the answer of the client on screen when a switch to another client is abandoned', async () => {
    let state: { notifications?: string[]; isLoading?: boolean; refetch?: () => Promise<void> } = {};
    const Probe = () => {
      const { notifications, isLoading, refetch } = useNotifications();
      React.useEffect(() => {
        state = { notifications: notifications?.map((notification) => notification.id), isLoading, refetch };
      });

      return null;
    };
    const never = new Promise<never>(() => {});
    const Suspends = ({ suspend }: { suspend: boolean }) => {
      if (suspend) {
        throw never;
      }

      return null;
    };
    let switchTenant: (tenant: string) => void = () => {};
    const App = () => {
      const [tenant, setTenant] = React.useState('acme');
      switchTenant = (next) => React.startTransition(() => setTenant(next));

      return (
        <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
          <React.Suspense fallback={null}>
            <Probe />
            <Suspends suspend={tenant === 'globex'} />
          </React.Suspense>
        </NovuProvider>
      );
    };
    render(<App />);
    await flush();
    heldLists.set('dana@acme', () => {});
    let acmeRefetch: Promise<void> | undefined;
    act(() => {
      acmeRefetch = state.refetch?.();
    });
    await flush();

    act(() => switchTenant('globex'));
    await flush();
    await act(async () => {
      heldLists.get('dana@acme')?.();
      await acmeRefetch;
    });
    await flush();

    expect(state).toMatchObject({ notifications: ['acme_dana_notification'], isLoading: false });
  });

  it("does not show the old context's bell count in the Inbox when the route refuses the new context", async () => {
    const App = ({ tenant }: { tenant: string }) => (
      <Inbox
        applicationIdentifier="app"
        tokenEndpoint={TOKEN_ENDPOINT}
        context={{ tenant }}
        renderBell={(unreadCount) => <span data-testid="bell">{unreadCount.total}</span>}
      />
    );
    const view = render(<App tenant="acme" />);
    await flush(200);
    expect(view.getByTestId('bell').textContent).toBe('5');

    refusedTenants.add('initech');
    view.rerender(<App tenant="initech" />);
    await flush(200);

    expect(view.getByTestId('bell').textContent).toBe('0');
  });

  it("does not show the old context's notifications in the open Inbox while the new context's load", async () => {
    const App = ({ tenant }: { tenant: string }) => (
      <Inbox
        applicationIdentifier="app"
        tokenEndpoint={TOKEN_ENDPOINT}
        context={{ tenant }}
        open
        renderNotification={(notification) => <span>{notification.id}</span>}
      />
    );
    const view = render(<App tenant="acme" />);
    await flush(200);
    expect(document.body.textContent).toContain('acme_dana_notification');

    heldLists.set('dana@globex', () => {});
    view.rerender(<App tenant="globex" />);
    await flush(200);

    expect(document.body.textContent).not.toContain('acme_dana_notification');

    await act(async () => {
      heldLists.get('dana@globex')?.();
    });
    await flush(200);

    expect(document.body.textContent).toContain('globex_dana_notification');
  });

  it("does not show the old context's preferences in the Inbox while the new context's load", async () => {
    const App = ({ tenant }: { tenant: string }) => (
      <Inbox applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
        <Preferences />
      </Inbox>
    );
    const view = render(<App tenant="acme" />);
    await flush(200);
    expect(document.body.textContent).toContain('acme_workflow');

    heldPreferences.set('globex', () => {});
    view.rerender(<App tenant="globex" />);
    await flush(200);

    expect(document.body.textContent).not.toContain('acme_workflow');

    await act(async () => {
      heldPreferences.get('globex')?.();
    });
    await flush(200);

    expect(document.body.textContent).toContain('globex_workflow');
  });

  it('takes context ids with a token source, and context data only with a hash', () => {
    const ids = (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant: 'acme' }}>
        {null}
      </NovuProvider>
    );
    const withData = (
      // @ts-expect-error the token route decides context data, so a token source takes ids only
      <NovuProvider
        applicationIdentifier="app"
        tokenEndpoint={TOKEN_ENDPOINT}
        context={{ tenant: { id: 'acme', data: { plan: 'pro' } } }}
      >
        {null}
      </NovuProvider>
    );
    const hashWithData = (
      <NovuProvider
        applicationIdentifier="app"
        subscriber="dana"
        context={{ tenant: { id: 'acme', data: { plan: 'pro' } } }}
      >
        {null}
      </NovuProvider>
    );

    expect([ids, withData, hashWithData]).toHaveLength(3);
  });

  it('rejects subscriber and hash props with a token source on NovuProvider and Inbox, and keeps them with a hash', () => {
    const rejected = [
      // @ts-expect-error the token decides who the user is
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} subscriber="dana">
        {null}
      </NovuProvider>,
      // @ts-expect-error the token decides who the user is
      <NovuProvider applicationIdentifier="app" getToken={async () => 'token'} subscriberId="dana">
        {null}
      </NovuProvider>,
      // @ts-expect-error the token replaces HMAC hashes
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} subscriberHash="hash">
        {null}
      </NovuProvider>,
      // @ts-expect-error the token replaces HMAC hashes
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} contextHash="hash">
        {null}
      </NovuProvider>,
      // @ts-expect-error the token decides who the user is
      <Inbox applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} subscriber="dana" />,
      // @ts-expect-error the token decides who the user is
      <Inbox applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} subscriberId="dana" />,
      // @ts-expect-error the token replaces HMAC hashes
      <Inbox applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} subscriberHash="hash" />,
      // @ts-expect-error the token replaces HMAC hashes
      <Inbox applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} contextHash="hash" />,
    ];
    const hashed = [
      <NovuProvider
        key="provider"
        applicationIdentifier="app"
        subscriber="dana"
        subscriberHash="hash"
        context={{ tenant: 'acme' }}
        contextHash="hash"
      >
        {null}
      </NovuProvider>,
      <Inbox
        key="inbox"
        applicationIdentifier="app"
        subscriber="dana"
        subscriberHash="hash"
        context={{ tenant: 'acme' }}
        contextHash="hash"
      />,
    ];

    expect([...rejected, ...hashed]).toHaveLength(10);
  });

  it('warns that a hash passed from plain JS with a token source is ignored, and signs in with the token', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fromPlainJs = { subscriberHash: 'hash' } as object;
    render(
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} {...fromPlainJs}>
        {null}
      </NovuProvider>
    );
    await flush();

    const messages = warn.mock.calls.map(([message]) => String(message));
    expect(messages.filter((message) => message.startsWith('[Novu] subscriberHash is ignored'))).toHaveLength(1);
    expect(tokenEndpointBodies).toEqual([{}]);
    warn.mockRestore();
  });

  it("shows the new context's data when a request of the old context answers after the switch", async () => {
    let state: { notifications?: string[]; workflow?: string } = {};
    const Probe = () => {
      const { notifications } = useNotifications();
      const { preferences } = usePreferences();
      state = {
        notifications: notifications?.map((notification) => notification.id),
        workflow: preferences?.[0]?.workflow?.identifier,
      };

      return null;
    };
    const App = ({ tenant }: { tenant: string }) => (
      <NovuProvider applicationIdentifier="app" tokenEndpoint={TOKEN_ENDPOINT} context={{ tenant }}>
        <Probe />
      </NovuProvider>
    );
    heldLists.set('dana@acme', () => {});
    heldPreferences.set('acme', () => {});
    const view = render(<App tenant="acme" />);
    await flush();

    view.rerender(<App tenant="globex" />);
    await flush();
    await act(async () => {
      heldLists.get('dana@acme')?.();
      heldPreferences.get('acme')?.();
    });
    await flush();

    expect(state).toEqual({ notifications: ['globex_dana_notification'], workflow: 'globex_workflow' });
  });
});

describe('hooks under a token source', () => {
  it('reads the subscription of the subscriber the token signed in', async () => {
    const Probe = () => {
      useSubscription({ topicKey: 'news' });

      return null;
    };
    render(
      <SignedInAs user="alice">
        <Probe />
      </SignedInAs>
    );
    await flush();

    const subscriptionRequests = requests.filter((request) => request.url.includes('/topics/news/subscriptions/'));
    expect(subscriptionRequests.map((request) => new URL(request.url).pathname.split('/').pop())).toEqual([
      'tk_news:si_alice:ctx_tenant:acme',
    ]);
  });

  it.each([
    { flag: 'on', stored: 'tk_news:si_carol:ctx_tenant:acme' },
    { flag: 'off', stored: 'tk_news:si_carol' },
  ])(
    'shows a subscription created for a subscriber with a context, with context preferences $flag',
    async ({ flag, stored }) => {
      server.contextPreferences = flag === 'on';
      let state: { subscription?: unknown; create?: ReturnType<typeof useCreateSubscription>['create'] } = {};
      const Probe = () => {
        const { subscription } = useSubscription({ topicKey: 'news' });
        const { create } = useCreateSubscription();
        state = { subscription, create };

        return null;
      };
      render(
        <NovuProvider applicationIdentifier="app" subscriberId="carol" context={{ tenant: 'acme' }}>
          <Probe />
        </NovuProvider>
      );
      await flush();
      expect(state.subscription).toBeNull();

      await act(async () => {
        await state.create?.({ topicKey: 'news' });
      });

      expect(state.subscription).toMatchObject({ id: 'sub_1', identifier: stored });
    }
  );

  it.each([
    { flag: 'on', stored: 'tk_news:si_carol:ctx_tenant:acme' },
    { flag: 'off', stored: 'tk_news:si_carol' },
  ])(
    'finds the subscription of a subscriber with a context that exists when it mounts, with context preferences $flag',
    async ({ flag, stored }) => {
      server.contextPreferences = flag === 'on';
      createdSubscriptions.set(stored, { id: 'sub_1', identifier: stored });
      let subscription: unknown;
      const Probe = () => {
        subscription = useSubscription({ topicKey: 'news' }).subscription;

        return null;
      };
      render(
        <NovuProvider applicationIdentifier="app" subscriberId="carol" context={{ tenant: 'acme' }}>
          <Probe />
        </NovuProvider>
      );
      await flush();

      expect(subscription).toMatchObject({ id: 'sub_1', identifier: stored });
    }
  );

  it('keeps the counts of two subscribers apart in one browser', async () => {
    const Counts = () => {
      useCounts({ filters: [{ read: false }] });

      return null;
    };
    render(
      <>
        <SignedInAs user="alice">
          <Counts />
        </SignedInAs>
        <SignedInAs user="bob">
          <Counts />
        </SignedInAs>
      </>
    );
    await flush();
    const refetchesAfterEventFor = async (user: string) => {
      const countRequests = () => requests.filter((request) => request.url.includes('/notifications/count'));
      const before = countRequests().length;
      const socket = FakeWebSocket.instances.find((ws) => subscriberOf(ws.token ?? '') === user);
      socket?.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({ event: 'unread_count_changed', data: { counts: { total: 3, severity: {} } } }),
        })
      );
      await flush();

      return countRequests()
        .slice(before)
        .map((request) => request.subscriberId);
    };

    expect(await refetchesAfterEventFor('alice')).toEqual(['alice']);
    expect(await refetchesAfterEventFor('bob')).toEqual(['bob']);
  });

  it.each([
    { when: 'while the hook is mounted', mountedFirst: true },
    { when: 'before the hook mounted', mountedFirst: false },
  ])('reports a sign-in that failed $when instead of loading forever', async ({ mountedFirst }) => {
    const onError = vi.fn();
    let state: ReturnType<typeof useSubscription> | undefined;
    const Probe = () => {
      state = useSubscription({ topicKey: 'news', onError });

      return null;
    };
    const App = ({ showProbe }: { showProbe: boolean }) => (
      <NovuProvider
        applicationIdentifier="app"
        getToken={async () => {
          throw new Error('signed out');
        }}
      >
        {showProbe && <Probe />}
      </NovuProvider>
    );
    const { rerender } = render(<App showProbe={mountedFirst} />);
    await flush();
    rerender(<App showProbe />);
    await flush();

    expect(state?.isLoading).toBe(false);
    expect(state?.error).toBeDefined();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('drops the chat of the user before when a renewal signs in someone else', async () => {
    let user = 'alice';
    let state: { novu?: ReturnType<typeof useNovu>; texts?: string[] } = {};
    const Probe = () => {
      const novu = useNovu();
      const { messages } = useWebChat({ agentId: 'agent_1', conversationId: 'conv_1' });
      state = { novu, texts: messages.map((message) => JSON.stringify(message)) };

      return null;
    };
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => `login:${user}`}>
        <Probe />
      </NovuProvider>
    );
    await flush(200);
    expect(state.texts?.some((text) => text.includes('alice private'))).toBe(true);

    user = 'bob';
    signedOut.add('alice');
    await act(async () => {
      await state.novu?.notifications.count({ filters: [{ read: false }] });
    });
    await flush(200);

    expect(state.novu?.subscriberId).toBe('bob');
    expect(state.texts?.some((text) => text.includes('alice private'))).toBe(false);
  });

  it('does not show an error from a list the user before started, once someone else signed in', async () => {
    let user = 'alice';
    let state: { novu?: ReturnType<typeof useNovu>; notifications?: string[]; error?: unknown } = {};
    const Probe = () => {
      const novu = useNovu();
      const { notifications, error } = useNotifications();
      state = { novu, notifications: notifications?.map((notification) => notification.id), error };

      return null;
    };
    heldLists.set('alice', () => {});
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => `login:${user}`}>
        <Probe />
      </NovuProvider>
    );
    await flush();

    user = 'bob';
    signedOut.add('alice');
    await act(async () => {
      await state.novu?.notifications.count({ filters: [{ read: false }] });
    });
    await flush();
    await act(async () => {
      heldLists.get('alice')?.();
    });
    await flush();

    expect(state.novu?.subscriberId).toBe('bob');
    expect(state.notifications).toEqual(['bob_notification']);
    expect(state.error).toBeUndefined();
  });

  it('does not report an error for a subscription request of the context before a renewal', async () => {
    let tenant = 'acme';
    const onError = vi.fn();
    let state: { novu?: ReturnType<typeof useNovu>; subscription?: ReturnType<typeof useSubscription> } = {};
    const Probe = () => {
      state = { novu: useNovu(), subscription: useSubscription({ topicKey: 'news', onError }) };

      return null;
    };
    heldSubscriptions.set('dana@acme', () => {});
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => `login:dana@${tenant}`}>
        <Probe />
      </NovuProvider>
    );
    await flush();

    tenant = 'globex';
    signedOut.add('dana@acme');
    await act(async () => {
      await state.novu?.notifications.count({ filters: [{ read: false }] });
    });
    await flush();
    await act(async () => {
      heldSubscriptions.get('dana@acme')?.();
    });
    await flush();

    expect(state.novu?.contextKey).toBe('tenant:globex');
    expect(state.subscription?.error).toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
    expect(state.subscription?.subscription).toMatchObject({ id: 'sub_globex' });
  });

  it('shows the data of the user a renewal signed in, not of the one before', async () => {
    let user = 'alice';
    let state: {
      novu?: ReturnType<typeof useNovu>;
      notifications?: string[];
      unread?: number;
      emailEnabled?: boolean;
      subscription?: unknown;
    } = {};
    const Probe = () => {
      const novu = useNovu();
      const { notifications } = useNotifications();
      const { counts } = useCounts({ filters: [{ read: false }] });
      const { preferences } = usePreferences();
      const { subscription } = useSubscription({ topicKey: 'news' });
      state = {
        novu,
        notifications: notifications?.map((notification) => notification.id),
        unread: counts?.[0]?.count,
        emailEnabled: preferences?.[0]?.channels.email,
        subscription,
      };

      return null;
    };
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => `login:${user}`}>
        <Probe />
      </NovuProvider>
    );
    await flush();
    expect(state).toMatchObject({ notifications: ['alice_notification'], unread: 0, emailEnabled: false });
    expect(state.subscription).toBeNull();

    user = 'bob';
    signedOut.add('alice');
    await act(async () => {
      await state.novu?.notifications.count({ filters: [{ read: false }] });
    });
    await flush();

    expect(state.novu?.subscriberId).toBe('bob');
    expect(state).toMatchObject({
      notifications: ['bob_notification'],
      unread: 2,
      emailEnabled: true,
      subscription: { id: 'sub_bob' },
    });
  });
});

describe('hooks after the socket was down', () => {
  it('shows a notification sent while the socket was down, in the list and the count, without a reload', async () => {
    let state: { notifications?: string[]; unread?: number } = {};
    const Probe = () => {
      const { notifications } = useNotifications();
      const { counts } = useCounts({ filters: [{ read: false }] });
      state = { notifications: notifications?.map((notification) => notification.id), unread: counts?.[0]?.count };

      return null;
    };
    render(
      <NovuProvider
        applicationIdentifier="app"
        getToken={async () => 'login:alice'}
        socketOptions={{ minReconnectionDelay: 10, maxReconnectionDelay: 20 }}
      >
        <Probe />
      </NovuProvider>
    );
    await flush();
    expect(state).toEqual({ notifications: ['alice_notification'], unread: 0 });

    newNotifications.set('alice', ['alice_sent_while_down']);
    await act(async () => {
      FakeWebSocket.instances.find((ws) => ws.readyState === FakeWebSocket.OPEN)?.drop();
    });
    await flush(100);

    expect(FakeWebSocket.instances.filter((ws) => ws.readyState === FakeWebSocket.OPEN)).toHaveLength(1);
    expect(state).toEqual({ notifications: ['alice_sent_while_down', 'alice_notification'], unread: 1 });
  });
});

describe('notifications changed by the API or another client', () => {
  const receive = async (event: string, notificationIds: string[], change = {}) => {
    await act(async () => {
      for (const socket of FakeWebSocket.instances) {
        socket.dispatchEvent(
          new MessageEvent('message', { data: JSON.stringify({ event, data: { notificationIds, ...change } }) })
        );
      }
    });
    await flush();
  };

  const renderLists = async (...lists: UseNotificationsProps[]) => {
    const shown: Array<string[] | undefined> = [];
    const Probe = ({ index }: { index: number }) => {
      shown[index] = useNotifications(lists[index]).notifications?.map((notification) => notification.id);

      return null;
    };
    render(
      <SignedInAs user="alice">
        {lists.map((_, index) => (
          <Probe key={index} index={index} />
        ))}
      </SignedInAs>
    );
    await flush();

    return shown;
  };

  it('takes them off the list, and loads the next ones when none is left', async () => {
    listPages.set('alice', [['4', '3', '2'], ['1']]);
    const shown = await renderLists({});
    expect(shown).toEqual([['4', '3', '2']]);

    await receive('notification_archived', ['4']);
    expect(shown).toEqual([['3', '2']]);

    listPages.set('alice', [['1']]);
    await receive('notification_deleted', ['3', '2']);
    expect(shown).toEqual([['1']]);
  });

  it('keeps the archived ones in an archived list, and takes the deleted ones off it', async () => {
    listPages.set('alice', [['2', '1']]);
    const shown = await renderLists({ archived: true });

    await receive('notification_archived', ['2']);
    expect(shown).toEqual([['2', '1']]);

    await receive('notification_deleted', ['2']);
    expect(shown).toEqual([['1']]);
  });

  it('moves a notification between the lists that it leaves and enters', async () => {
    const status = { isRead: false, isSeen: true, isArchived: false, isSnoozed: false };
    listPages.set('alice', [['3', '1']]);
    const shown = await renderLists({}, { read: false }, { realtime: false, seen: true });

    await receive('notification_updated', ['2'], {
      changes: { isSnoozed: false },
      notification: { ...status, id: '2', createdAt: '2' },
    });
    expect(shown).toEqual([
      ['3', '2', '1'],
      ['3', '2', '1'],
      ['3', '1'],
    ]);

    await receive('notification_updated', ['2'], { changes: { isRead: true } });
    expect(shown).toEqual([
      ['3', '2', '1'],
      ['3', '1'],
      ['3', '1'],
    ]);

    await receive('notification_updated', ['2'], { changes: { isSnoozed: true } });
    expect(shown).toEqual([
      ['3', '1'],
      ['3', '1'],
      ['3', '1'],
    ]);
  });

  it('moves the seen ones out of an unseen list, and refreshes only the counts that depend on seen', async () => {
    listPages.set('alice', [['3', '2', '1']]);
    const Probe = () => {
      useCounts({ filters: [{ seen: false }] });
      useCounts({ filters: [{ read: false }] });
      useCounts({ filters: [{ seen: false, archived: false }], realtime: false });

      return null;
    };
    render(
      <SignedInAs user="alice">
        <Probe />
      </SignedInAs>
    );
    const shown = await renderLists({ seen: false });
    requests.length = 0;

    await receive('notification_updated', ['3', '2'], { changes: { isSeen: true } });
    await receive('unseen_count_changed', []);

    expect(shown).toEqual([['1']]);
    const counted = requests.filter(({ url }) => url.includes('/notifications/count'));
    expect(counted.map(({ url }) => JSON.parse(new URL(url).searchParams.get('filters') ?? ''))).toEqual([
      [{ seen: false }],
    ]);
  });

  it('takes a notification off the snoozed list when its snooze ends', async () => {
    listPages.set('alice', [['2', '1']]);
    const shown = await renderLists({ snoozed: true }, {}, { archived: true });

    await act(async () => {
      const message = { _id: '2', transactionId: 'tx', content: 'Back', channel: 'in_app', cta: {}, severity: 'none' };
      for (const socket of FakeWebSocket.instances) {
        socket.dispatchEvent(
          new MessageEvent('message', { data: JSON.stringify({ event: 'notification_received', data: { message } }) })
        );
      }
    });
    await flush();

    expect(shown).toEqual([['1'], ['2', '1'], ['2', '1']]);
  });

  it('loads a list again that many notifications enter at once, and shows them with the ones it had', async () => {
    listPages.set('alice', [['3', '1']]);
    const shown = await renderLists(
      { seen: true },
      { read: true },
      { archived: true },
      { realtime: false, seen: true }
    );
    requests.length = 0;
    listPages.set('alice', [['4', '3', '2', '1']]);

    await receive('notification_updated', ['4', '2'], { changes: { isSeen: true } });

    expect(shown).toEqual([
      ['4', '3', '2', '1'],
      ['3', '1'],
      ['3', '1'],
      ['4', '3', '2', '1'],
    ]);
    expect(requests.filter(({ url }) => url.includes('/inbox/notifications?'))).toHaveLength(1);

    await receive('notification_archived', ['4', '2']);

    expect(shown[2]).toEqual(['4', '3', '2', '1']);
  });

  it('leaves the list to the app with realtime off, also next to a list with realtime on', async () => {
    listPages.set('alice', [['2', '1']]);
    const shown = await renderLists({ realtime: false }, { read: false });

    await receive('notification_archived', ['2']);

    expect(shown).toEqual([['2', '1'], ['1']]);
  });
});

describe('loading notifications', () => {
  it.each([true, false])(
    'keeps the pages shown before when fetchMore loads the next page (useCache %s)',
    async (useCache) => {
      listPages.set('alice', [['alice_1', 'alice_2'], ['alice_3', 'alice_4'], ['alice_5']]);
      let state: { notifications?: string[]; hasMore?: boolean; fetchMore?: () => Promise<void> } = {};
      const Probe = () => {
        const { notifications, hasMore, fetchMore } = useNotifications({ limit: 2 });
        state = { notifications: notifications?.map((notification) => notification.id), hasMore, fetchMore };

        return null;
      };
      render(
        <NovuProvider applicationIdentifier="app" getToken={async () => 'login:alice'} useCache={useCache}>
          <Probe />
        </NovuProvider>
      );
      await flush();
      expect(state).toMatchObject({ notifications: ['alice_1', 'alice_2'], hasMore: true });

      await act(async () => {
        await state.fetchMore?.();
      });
      await flush();
      expect(state).toMatchObject({ notifications: ['alice_1', 'alice_2', 'alice_3', 'alice_4'], hasMore: true });

      await act(async () => {
        await state.fetchMore?.();
      });
      await flush();
      expect(state).toMatchObject({
        notifications: ['alice_1', 'alice_2', 'alice_3', 'alice_4', 'alice_5'],
        hasMore: false,
      });
    }
  );

  it('shows only the reloaded first page when a next page requested before the reload answers after it (useCache false)', async () => {
    listPages.set('alice', [['alice_1', 'alice_2'], ['alice_3', 'alice_4'], ['alice_5']]);
    let state: {
      notifications?: string[];
      hasMore?: boolean;
      fetchMore?: () => Promise<void>;
      refetch?: () => Promise<void>;
    } = {};
    const Probe = () => {
      const { notifications, hasMore, fetchMore, refetch } = useNotifications({ limit: 2 });
      state = { notifications: notifications?.map((notification) => notification.id), hasMore, fetchMore, refetch };

      return null;
    };
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => 'login:alice'} useCache={false}>
        <Probe />
      </NovuProvider>
    );
    await flush();
    expect(state).toMatchObject({ notifications: ['alice_1', 'alice_2'], hasMore: true });

    heldLists.set('alice?after=alice_2', () => {});
    heldLists.set('alice', () => {});
    act(() => {
      void state.fetchMore?.();
    });
    await flush();
    act(() => {
      void state.refetch?.();
    });
    await flush();
    await act(async () => {
      heldLists.get('alice')?.();
      heldLists.delete('alice');
    });
    await flush();
    await act(async () => {
      heldLists.get('alice?after=alice_2')?.();
      heldLists.delete('alice?after=alice_2');
    });
    await flush();
    expect(state).toMatchObject({ notifications: ['alice_1', 'alice_2'], hasMore: true });

    await act(async () => {
      await state.fetchMore?.();
    });
    await flush();
    expect(state).toMatchObject({ notifications: ['alice_1', 'alice_2', 'alice_3', 'alice_4'], hasMore: true });
  });

  it('shows the list of the filter chosen last when a reload started before the filter change answers after it', async () => {
    let state: { notifications?: string[]; refetch?: () => Promise<void> } = {};
    const Probe = ({ read }: { read?: boolean }) => {
      const { notifications, refetch } = useNotifications({ read });
      state = { notifications: notifications?.map((notification) => notification.id), refetch };

      return null;
    };
    const App = ({ read }: { read?: boolean }) => (
      <NovuProvider applicationIdentifier="app" getToken={async () => 'login:alice'}>
        <Probe read={read} />
      </NovuProvider>
    );
    const { rerender } = render(<App />);
    await flush();
    expect(state.notifications).toEqual(['alice_notification']);

    heldLists.set('alice', () => {});
    act(() => {
      void state.refetch?.();
    });
    await flush();
    rerender(<App read />);
    await flush();
    expect(state.notifications).toEqual(['alice_read_notification']);

    await act(async () => {
      heldLists.get('alice')?.();
    });
    await flush();
    expect(state.notifications).toEqual(['alice_read_notification']);
  });
});

describe('signing out', () => {
  type State = {
    novu?: ReturnType<typeof useNovu>;
    notifications?: string[];
    unread?: number;
    loading?: Record<string, boolean>;
    errors?: unknown[];
  };
  const renderSignedIn = (user: string | null = 'alice') => {
    const source = { user, calls: 0 };
    let state: State = {};
    const Probe = () => {
      const novu = useNovu();
      const notifications = useNotifications();
      const counts = useCounts({ filters: [{ read: false }] });
      const preferences = usePreferences();
      const subscription = useSubscription({ topicKey: 'news' });
      state = {
        novu,
        notifications: notifications.notifications?.map((notification) => notification.id),
        unread: counts.counts?.[0]?.count,
        loading: {
          notifications: notifications.isLoading,
          counts: counts.isLoading,
          preferences: preferences.isLoading,
          subscription: subscription.isLoading,
        },
        errors: [notifications.error, counts.error, preferences.error, subscription.error].filter(Boolean),
      };

      return null;
    };
    const getToken = async () => {
      source.calls += 1;

      return source.user === null ? null : `login:${source.user}`;
    };
    const view = render(
      <NovuProvider applicationIdentifier="app" getToken={getToken}>
        <Probe />
        <Inbox
          open
          renderBell={(unreadCount) => <span data-testid="bell">{unreadCount.total}</span>}
          renderNotification={(notification) => <span>{notification.id}</span>}
        />
      </NovuProvider>
    );

    return { source, view, state: () => state };
  };
  const countUnread = async (state: State) => {
    await act(async () => {
      await state.novu?.notifications.count({ filters: [{ read: false }] });
    });
    await flush(200);
  };

  it.each([
    {
      how: 'useNovu().signOut()',
      signOut: async (state: State) => {
        await act(async () => {
          await state.novu?.signOut();
        });
      },
    },
    {
      how: 'a token source that refuses the renewal',
      signOut: async (state: State, source: { user: string | null }) => {
        source.user = null;
        signedOut.add('alice');
        await countUnread(state);
      },
    },
  ])(
    'clears the Inbox and the hooks on $how, calls the token source no more, even from a later call, and shows the next user on signIn',
    async ({ signOut }) => {
      const { source, view, state } = renderSignedIn();
      await flush(200);
      expect(state()).toMatchObject({ notifications: ['alice_notification'], unread: 0 });
      expect(document.body.textContent).toContain('alice_notification');

      await signOut(state(), source);
      await flush(200);
      const callsAfterSignOut = source.calls;
      await flush(500);

      expect(state().novu?.subscriberId).toBeUndefined();
      expect(state().notifications).toBeUndefined();
      expect(state().unread).toBeUndefined();
      expect(state().loading).toEqual({ notifications: false, counts: false, preferences: false, subscription: false });
      expect(state().errors).toEqual([]);
      expect(document.body.textContent).not.toContain('alice_notification');
      expect(view.getByTestId('bell').textContent).toBe('0');
      expect(source.calls).toBe(callsAfterSignOut);
      expect(FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED)).toEqual([]);

      source.user = 'bob';
      const now = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
      await countUnread(state());

      expect(state().novu?.subscriberId).toBeUndefined();
      expect(state().notifications).toBeUndefined();
      expect(source.calls).toBe(callsAfterSignOut);

      await act(async () => {
        await state().novu?.signIn();
      });
      await flush(200);

      expect(state().novu?.subscriberId).toBe('bob');
      expect(state()).toMatchObject({ notifications: ['bob_notification'], unread: 2 });
      expect(document.body.textContent).toContain('bob_notification');
      expect(view.getByTestId('bell').textContent).toBe('2');
    }
  );
});

describe('a channel request in flight at signOut', () => {
  it.each([
    { kind: 'endpoint', path: '/v1/inbox/channel-endpoints/ep' },
    { kind: 'connection', path: '/v1/inbox/channel-connections/conn' },
  ])('does not bring back an error into the $kind hook, nor into the next user', async ({ kind, path }) => {
    let user: string | null = 'alice';
    let shown: { identifier?: string; error?: unknown } = {};
    const onError = vi.fn();
    let novu: ReturnType<typeof useNovu> | undefined;
    const Probe = () => {
      novu = useNovu();
      const result =
        kind === 'endpoint'
          ? (() => {
              const { endpoint, error } = useChannelEndpoint({ identifier: 'ep', onError });

              return { identifier: endpoint?.identifier, error };
            })()
          : (() => {
              const { connection, error } = useChannelConnection({ identifier: 'conn', onError });

              return { identifier: connection?.identifier, error };
            })();
      shown = result;

      return null;
    };
    heldChannelGets.set(path, () => {});
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => (user ? `login:${user}` : null)}>
        <Probe />
      </NovuProvider>
    );
    await flush(200);

    await act(async () => {
      await novu?.signOut();
    });
    heldChannelGets.get(path)?.();
    await flush(200);
    expect(shown).toEqual({ identifier: undefined, error: undefined });

    user = 'bob';
    await act(async () => {
      await novu?.signIn();
    });
    await flush(200);

    expect(shown.error).toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('subscriptions with their own identifiers', () => {
  it('keeps showing its own subscription when another identifier is created on the same topic', async () => {
    createdSubscriptions.set('digest:ctx_daily', { id: 'sub_daily', identifier: 'digest:ctx_daily' });
    let state: { subscription?: string; create?: ReturnType<typeof useCreateSubscription>['create'] } = {};
    const Probe = () => {
      const { subscription } = useSubscription({ topicKey: 'news', identifier: 'digest:ctx_daily' });
      const { create } = useCreateSubscription();
      state = { subscription: subscription?.id, create };

      return null;
    };
    render(
      <NovuProvider applicationIdentifier="app" subscriberId="carol" context={{ tenant: 'acme' }}>
        <Probe />
      </NovuProvider>
    );
    await flush();
    expect(state.subscription).toBe('sub_daily');

    await act(async () => {
      await state.create?.({ topicKey: 'news', identifier: 'digest' });
    });

    expect(state.subscription).toBe('sub_daily');
  });
});

describe('a subscriber signed in with a hash whose first sign-in fails', () => {
  it('shows the error in the subscription hook instead of loading forever', async () => {
    let shown: { isLoading?: boolean; error?: string } = {};
    const onError = vi.fn();
    const Probe = () => {
      const { isLoading, error } = useSubscription({ topicKey: 'news', onError });
      shown = { isLoading, error: error?.message };

      return null;
    };
    render(
      <NovuProvider
        applicationIdentifier="app"
        subscriberId="carol"
        subscriberHash="carol_hash"
        context={{ tenant: 'acme' }}
        contextHash="wrong_hash"
      >
        <Probe />
      </NovuProvider>
    );
    await flush(200);

    expect(shown).toEqual({ isLoading: false, error: expect.any(String) });
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('switching the context of a subscriber signed in with a hash', () => {
  it("shows the new context's subscription once its hash arrives after a refused switch, without an error", async () => {
    const Probe = ({ tenant, contextHash }: { tenant: string; contextHash: string }) => (
      <NovuProvider
        applicationIdentifier="app"
        subscriberId="carol"
        subscriberHash="carol_hash"
        context={{ tenant }}
        contextHash={contextHash}
      >
        <Shown />
      </NovuProvider>
    );
    let shown: { subscription?: string; error?: string } = {};
    const Shown = () => {
      const { subscription, error } = useSubscription({ topicKey: 'news' });
      shown = { subscription: subscription?.identifier, error: error?.message };

      return null;
    };
    for (const tenant of ['acme', 'globex']) {
      const identifier = `tk_news:si_carol:ctx_tenant:${tenant}`;
      createdSubscriptions.set(identifier, { id: `sub_${tenant}`, identifier });
    }
    const view = render(<Probe tenant="acme" contextHash="hash_acme" />);
    await flush(200);
    expect(shown).toEqual({ subscription: 'tk_news:si_carol:ctx_tenant:acme', error: undefined });

    view.rerender(<Probe tenant="globex" contextHash="hash_acme" />);
    await flush(200);
    view.rerender(<Probe tenant="globex" contextHash="hash_globex" />);
    await flush(200);

    expect(shown).toEqual({ subscription: 'tk_news:si_carol:ctx_tenant:globex', error: undefined });
  });
});

describe('signOut while the first token request runs', () => {
  it('reports no error from the subscription hooks, and loads them for the next user', async () => {
    authRoute.delayMs = 100;
    let shown: { subscription?: unknown; subscriptions?: unknown; errors: unknown[] } = { errors: [] };
    const onError = vi.fn();
    let novu: ReturnType<typeof useNovu> | undefined;
    const Probe = () => {
      novu = useNovu();
      const one = useSubscription({ topicKey: 'news', identifier: 'news-digest', onError });
      const all = useSubscriptions({ topicKey: 'news', onError });
      shown = {
        subscription: one.subscription?.id,
        subscriptions: all.subscriptions?.map((subscription) => subscription.id),
        errors: [one.error, all.error].filter(Boolean),
      };

      return null;
    };
    render(
      <NovuProvider applicationIdentifier="app" tokenEndpoint={AUTH_ROUTE}>
        <Probe />
      </NovuProvider>
    );
    await flush(20);

    await act(async () => {
      await novu?.signOut();
    });
    await flush(200);

    expect(shown.errors).toEqual([]);
    expect(onError).not.toHaveBeenCalled();

    authRoute.user = 'bob';
    await act(async () => {
      await novu?.signIn();
    });
    await flush(300);

    expect(shown).toEqual({ subscription: 'sub_bob', subscriptions: ['sub_bob'], errors: [] });
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('a subscription request in flight at signOut', () => {
  it('does not bring back an error into useSubscription with an identifier, nor into the next user', async () => {
    let user: string | null = 'alice';
    let shown: { subscription?: unknown; error?: unknown } = {};
    const onError = vi.fn();
    let novu: ReturnType<typeof useNovu> | undefined;
    const Probe = () => {
      novu = useNovu();
      const { subscription, error } = useSubscription({ topicKey: 'news', identifier: 'news-digest', onError });
      shown = { subscription, error };

      return null;
    };
    heldSubscriptions.set('alice', () => {});
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => (user ? `login:${user}` : null)}>
        <Probe />
      </NovuProvider>
    );
    await flush(200);

    await act(async () => {
      await novu?.signOut();
    });
    heldSubscriptions.get('alice')?.();
    await flush(200);
    expect(shown).toEqual({ subscription: undefined, error: undefined });

    user = 'bob';
    await act(async () => {
      await novu?.signIn();
    });
    await flush(200);

    expect(shown).toEqual({ subscription: expect.objectContaining({ id: 'sub_bob' }), error: undefined });
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not bring back an error into useSubscriptions, nor into the next user', async () => {
    let user: string | null = 'alice';
    let shown: { subscriptions?: string[]; error?: unknown } = {};
    const onError = vi.fn();
    let novu: ReturnType<typeof useNovu> | undefined;
    const Probe = () => {
      novu = useNovu();
      const { subscriptions, error } = useSubscriptions({ topicKey: 'news', onError });
      shown = { subscriptions: subscriptions?.map((subscription) => subscription.id), error };

      return null;
    };
    heldSubscriptionLists.set('alice', () => {});
    render(
      <NovuProvider applicationIdentifier="app" getToken={async () => (user ? `login:${user}` : null)}>
        <Probe />
      </NovuProvider>
    );
    await flush(200);

    await act(async () => {
      await novu?.signOut();
    });
    heldSubscriptionLists.get('alice')?.();
    await flush(200);
    expect(shown.error).toBeUndefined();

    user = 'bob';
    await act(async () => {
      await novu?.signIn();
    });
    await flush(200);

    expect(shown).toEqual({ subscriptions: ['sub_bob'], error: undefined });
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('a token route that fails on mount', () => {
  it('shows the error in the channel hooks, and their data once a sign-in succeeds', async () => {
    let novu: ReturnType<typeof useNovu> | undefined;
    let hooks: Record<string, unknown> = {};
    const Probe = () => {
      novu = useNovu();
      const connection = useChannelConnection({ identifier: 'conn' });
      const connections = useChannelConnections();
      const endpoint = useChannelEndpoint({ identifier: 'ep' });
      const endpoints = useChannelEndpoints();
      hooks = {
        connection: connection.error ? 'error' : connection.connection?.identifier,
        connections: connections.error ? 'error' : connections.connections.map((item) => item.identifier),
        endpoint: endpoint.error ? 'error' : endpoint.endpoint?.identifier,
        endpoints: endpoints.error ? 'error' : endpoints.endpoints.map((item) => item.identifier),
      };

      return null;
    };
    authRoute.status = 500;
    render(
      <NovuProvider applicationIdentifier="app" tokenEndpoint={AUTH_ROUTE}>
        <Probe />
      </NovuProvider>
    );
    await flush(200);
    expect(hooks).toEqual({ connection: 'error', connections: 'error', endpoint: 'error', endpoints: 'error' });

    authRoute.status = 200;
    await act(async () => {
      await novu?.signIn();
    });
    await flush(200);

    expect(hooks).toEqual({
      connection: 'conn_alice',
      connections: ['conn_alice'],
      endpoint: 'ep_alice',
      endpoints: ['ep_alice'],
    });
  });
});

describe('signing out, a failed sign-in, and the next user, end to end', () => {
  // Vitest runs from packages/react.
  const ARTIFACT = resolve('test-artifacts/sign-out-timeline.json');

  it("never shows the user before, nor opens a socket as them, from signOut until the next user's data", async () => {
    let novu: ReturnType<typeof useNovu> | undefined;
    let hooks: Record<string, unknown> = {};
    const Probe = () => {
      novu = useNovu();
      const notifications = useNotifications();
      const counts = useCounts({ filters: [{ read: false }] });
      const preferences = usePreferences();
      const subscriptions = useSubscriptions({ topicKey: 'news' });
      const schedule = useSchedule();
      const connections = useChannelConnections();
      hooks = {
        notifications: notifications.notifications?.map((notification) => notification.id),
        unread: counts.counts?.[0]?.count,
        emailEnabled: preferences.preferences?.[0]?.channels.email,
        subscriptions: subscriptions.subscriptions?.map((subscription) => subscription.id),
        schedule: schedule.schedule?.weeklySchedule?.monday?.hours?.[0]?.end,
        connections: connections.connections.map((connection) => connection.identifier),
      };

      return null;
    };
    extraUnread.set('alice', 4);
    const view = render(
      <NovuProvider applicationIdentifier="app" tokenEndpoint={AUTH_ROUTE}>
        <Probe />
        <Inbox
          open
          tabs={[
            { label: 'All', filter: { tags: [] } },
            { label: 'Alerts', filter: { tags: ['alerts'] } },
          ]}
          renderBell={(unreadCount) => <span data-testid="bell">{unreadCount.total}</span>}
          renderNotification={(notification) => <span>{notification.id}</span>}
        />
      </NovuProvider>
    );
    const subscriberOfSocket = (ws: FakeWebSocket) => subscriberOf(ws.token ?? '');
    let socketsBeforeSignOut = Number.POSITIVE_INFINITY;
    const timeline: Array<Record<string, unknown>> = [];
    const record = (stage: string) => {
      const entry = {
        stage,
        subscriberId: novu?.subscriberId,
        isSignedOut: novu?.isSignedOut,
        hooks,
        bell: view.getByTestId('bell').textContent,
        inboxShowsAlice: document.body.textContent?.includes('alice') ?? false,
        openSockets: FakeWebSocket.instances
          .filter((ws) => ws.readyState !== FakeWebSocket.CLOSED)
          .map(subscriberOfSocket),
        socketsOpenedSinceFirstSignOut: FakeWebSocket.instances.slice(socketsBeforeSignOut).map(subscriberOfSocket),
      };
      timeline.push(entry);
      mkdirSync(dirname(ARTIFACT), { recursive: true });
      writeFileSync(ARTIFACT, `${JSON.stringify(timeline, null, 2)}\n`);

      return entry;
    };
    const expectNoAlice = (entry: ReturnType<typeof record>) => {
      expect(JSON.stringify(entry.hooks)).not.toContain('alice');
      expect(entry.hooks.unread).toBeUndefined();
      expect(entry.bell).toBe('0');
      expect(entry.inboxShowsAlice).toBe(false);
      expect(entry.openSockets).not.toContain('alice');
      expect(entry.socketsOpenedSinceFirstSignOut).not.toContain('alice');
    };
    const signIn = async () => {
      await act(async () => {
        await novu?.signIn();
      });
      await flush(200);
    };
    const signOut = async () => {
      await act(async () => {
        await novu?.signOut();
      });
      await flush(200);
    };
    await flush(300);

    const alice = record('1. alice signed in');
    expect(alice.hooks).toMatchObject({
      notifications: ['alice_notification'],
      unread: 4,
      subscriptions: ['sub_alice'],
    });
    expect(alice.bell).toBe('4');
    expect(alice.openSockets).toEqual(['alice']);

    // A count refresh of alice's is running at signOut: the bell count is in, the tab counts are not.
    heldTabCounts.set('alice', () => {});
    await act(async () => {
      FakeWebSocket.instances
        .find((ws) => ws.readyState === FakeWebSocket.OPEN)
        ?.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({ event: 'unread_count_changed', data: { counts: { total: 4, severity: {} } } }),
          })
        );
    });
    await flush();
    socketsBeforeSignOut = FakeWebSocket.instances.length;
    await signOut();
    await act(async () => {
      heldTabCounts.get('alice')?.();
    });
    await flush(200);
    expectNoAlice(record('2. signOut, then a count refresh of alice answers'));

    authRoute.status = 500;
    authRoute.delayMs = 100;
    await signIn();
    await act(async () => {
      await novu?.socket.connect();
      novu?.on('notifications.unseen_count_changed', () => {});
    });
    await flush(200);
    const failed = record('3. slow signIn fails with 500, then socket.connect() and a socket listener');
    expect(failed.isSignedOut).toBe(false);
    expectNoAlice(failed);

    await signOut();
    expectNoAlice(record('4. signOut again'));

    authRoute.status = 200;
    authRoute.delayMs = 150;
    let signingIn: Promise<void> | undefined;
    act(() => {
      signingIn = novu?.signIn();
    });
    await flush(30);
    await signOut();
    await act(async () => {
      await signingIn;
    });
    await flush(200);
    const cancelled = record('5. slow signIn as alice, cancelled by a signOut before it answers');
    expect(cancelled.isSignedOut).toBe(true);
    expectNoAlice(cancelled);

    authRoute.user = 'bob';
    authRoute.delayMs = 0;
    await signIn();
    const bob = record('6. bob signs in');
    expect(bob.subscriberId).toBe('bob');
    expect(bob.hooks).toEqual({
      notifications: ['bob_notification'],
      unread: 2,
      emailEnabled: true,
      subscriptions: ['sub_bob'],
      schedule: '05:00 PM bob',
      connections: ['conn_bob'],
    });
    expect(bob.bell).toBe('2');
    expect(bob.inboxShowsAlice).toBe(false);
    expect(bob.openSockets).toEqual(['bob']);
    expect(bob.socketsOpenedSinceFirstSignOut).not.toContain('alice');
  });
});

describe('a token route that never answers', () => {
  const ARTIFACT = resolve('test-artifacts/token-timeout-timeline.json');
  const TIMEOUT_MS = 10_000;

  it('shows the loading Inbox for 10 s, then a failed sign-in (not the refused empty state) while staying signed in, and recovers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    try {
      const timeline: Array<Record<string, unknown>> = [];
      const elapse = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
      const renderInbox = () => {
        let novu: ReturnType<typeof useNovu> | undefined;
        let hooks: { notifications?: string[]; unread?: number; loading?: boolean[]; errors?: unknown[] } = {};
        let refetch: () => Promise<void> = async () => {};
        let late: string[] | undefined;
        let mountLate: () => void = () => {};
        const LateProbe = () => {
          const { notifications } = useNotifications();
          late = notifications?.map((notification) => notification.id);

          return null;
        };
        const LateMount = () => {
          const [shown, setShown] = React.useState(false);
          mountLate = () => setShown(true);

          return shown ? <LateProbe /> : null;
        };
        const Probe = () => {
          novu = useNovu();
          const notifications = useNotifications();
          const counts = useCounts({ filters: [{ read: false }] });
          hooks = {
            notifications: notifications.notifications?.map((notification) => notification.id),
            unread: counts.counts?.[0]?.count,
            loading: [notifications.isLoading, counts.isLoading],
            errors: [notifications.error, counts.error].flatMap((error) =>
              error instanceof Error ? [error.message] : []
            ),
          };
          refetch = async () => {
            await Promise.all([notifications.refetch(), counts.refetch()]);
          };

          return null;
        };
        const view = render(
          <NovuProvider applicationIdentifier="app" tokenEndpoint={AUTH_ROUTE}>
            <Probe />
            <LateMount />
            <Inbox
              open
              renderBell={(unreadCount) => <span data-testid="bell">{unreadCount.total}</span>}
              renderNotification={(notification) => <span>{notification.id}</span>}
            />
          </NovuProvider>
        );

        return (stage: string) => {
          const entry = {
            stage,
            isSignedOut: novu?.isSignedOut,
            subscriberId: novu?.subscriberId,
            hooks,
            lateHook: late,
            bell: view.getByTestId('bell').textContent,
            skeleton: document.querySelector('.nv-notificationList__skeleton') !== null,
            emptyNotice: document.querySelector('[data-localization="notifications.emptyNotice"]')?.textContent,
            signInFailed: document.querySelector('[data-localization="signInFailed.notice"]')?.textContent,
            inboxText: document.body.textContent,
          };
          timeline.push(entry);
          mkdirSync(dirname(ARTIFACT), { recursive: true });
          writeFileSync(ARTIFACT, `${JSON.stringify(timeline, null, 2)}\n`);

          return { ...entry, novu, refetch, mountLate };
        };
      };
      const shownState = ({ hooks, bell, skeleton }: ReturnType<ReturnType<typeof renderInbox>>) => ({
        notifications: hooks.notifications,
        unread: hooks.unread,
        loading: hooks.loading,
        hasErrors: Boolean(hooks.errors?.length),
        bell,
        skeleton,
      });

      authRoute.status = 401;
      const refusedRecord = renderInbox();
      await elapse(TIMEOUT_MS + 1000);
      const refused = refusedRecord('refused: the route answered 401');
      cleanup();

      authRoute.status = 200;
      authRoute.hangs = true;
      const record = renderInbox();
      await elapse(TIMEOUT_MS - 500);
      const waiting = record('hung: 9.5 s, the route has not answered');
      expect(waiting.hooks).toMatchObject({ notifications: undefined, loading: [true, true], errors: [] });
      expect([waiting.skeleton, waiting.emptyNotice]).toEqual([true, undefined]);
      expect(waiting.isSignedOut).toBe(false);

      await elapse(1500);
      const timedOut = record('hung: 11 s, the token fetch timed out');
      // The hooks end empty as after a refusal, but report the failed sign-in, and the Inbox says it can't load
      // instead of looking empty: the user is still signed in, and "Try again" is offered.
      expect({ ...shownState(timedOut), hasErrors: false }).toEqual(shownState(refused));
      expect(timedOut.hooks.errors?.length).toBeGreaterThan(0);
      expect([refused.emptyNotice, refused.signInFailed]).toEqual(['Quiet for now. Check back later.', undefined]);
      expect([timedOut.emptyNotice, timedOut.signInFailed]).toEqual([undefined, "Can't load right now."]);
      expect(timedOut.inboxText).toContain('Try again');
      expect(timedOut.hooks.loading).toEqual([false, false]);
      expect(timedOut.isSignedOut).toBe(false);
      expect(refused.isSignedOut).toBe(true);

      act(() => timedOut.mountLate());
      await elapse(500);
      record('hung: 11.5 s, a hook mounts during the cooldown');
      authRoute.hangs = false;
      await elapse(TIMEOUT_MS);
      act(() => {
        void timedOut.refetch();
      });
      await elapse(500);
      const recovered = record('recovered: the route answers, a refetch after the cooldown signs in');
      expect(recovered.subscriberId).toBe('alice');
      expect(recovered.inboxText).toContain('alice_notification');
      expect(recovered.lateHook).toEqual(['alice_notification']);
      expect(recovered.hooks).toMatchObject({
        notifications: ['alice_notification'],
        unread: 0,
        loading: [false, false],
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a renewal that times out', () => {
  it('loads a hook that mounted during the cooldown once another call renews the same user', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    try {
      const elapse = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
      let novu: ReturnType<typeof useNovu> | undefined;
      let late: { notifications?: string[]; error?: unknown } = {};
      let mountLate: () => void = () => {};
      const Grab = () => {
        novu = useNovu();

        return null;
      };
      const LateProbe = () => {
        const { notifications, error } = useNotifications({ realtime: false });
        late = { notifications: notifications?.map((notification) => notification.id), error };

        return null;
      };
      const LateMount = () => {
        const [shown, setShown] = React.useState(false);
        mountLate = () => setShown(true);

        return shown ? <LateProbe /> : null;
      };
      render(
        <NovuProvider applicationIdentifier="app" tokenEndpoint={AUTH_ROUTE}>
          <Grab />
          <LateMount />
        </NovuProvider>
      );
      const settle = async <T,>(call: Promise<T> | undefined) => {
        let result: T | undefined;
        void call?.then((value) => {
          result = value;
        });
        await elapse(100);

        return result;
      };
      await elapse(100);
      const signedIn = await settle(novu?.notifications.list());
      expect(signedIn?.data?.notifications.map(({ id }) => id)).toEqual(['alice_notification']);

      authRoute.hangs = true;
      await elapse(11 * 60 * 1000);
      void novu?.notifications.count({ filters: [{ read: false }] });
      await elapse(10_000);
      expect(novu?.subscriberId).toBe('alice');

      act(() => mountLate());
      await elapse(100);
      expect(late.error).toBeDefined();

      authRoute.hangs = false;
      await elapse(10_000);
      const renewed = await settle(novu?.notifications.count({ filters: [{ read: false }] }));
      expect(renewed?.error).toBeUndefined();

      expect(late).toEqual({ notifications: ['alice_notification'], error: undefined });
    } finally {
      vi.useRealTimers();
    }
  });
});
