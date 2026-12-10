import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NovuUI } from '../novuUI';

const TOKEN_ENDPOINT = '/api/novu-token';

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const sessionJwt = () =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ subscriberId: 'user_1', exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const notification = {
  id: 'n1',
  subject: 'Your order shipped',
  body: 'It arrives tomorrow',
  to: { subscriberId: 'user_1' },
  isRead: false,
  isSeen: false,
  isArchived: false,
  isSnoozed: false,
  createdAt: new Date().toISOString(),
  channelType: 'in_app',
  tags: [],
};

/**
 * The customer's token route and Novu's API, recording what the components asked for. The token route answers
 * `tokenRoute`; while `holdTokenRoute` is set it answers only when released, like a slow route.
 */
const createBackend = () => {
  let tokenRouteStatus = 200;
  let held: Promise<void> | undefined;
  let release = () => {};
  const calls: string[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith(TOKEN_ENDPOINT)) {
      calls.push('token-route');
      await held;

      return tokenRouteStatus === 200
        ? respond(200, { token: 'login-token' })
        : respond(tokenRouteStatus, { message: 'down' });
    }
    const path = new URL(url).pathname.replace(/^\/v1/, '');
    calls.push(path);
    if (path === '/inbox/session') {
      return respond(200, {
        data: {
          token: sessionJwt(),
          unreadCount: { total: 1, severity: {} },
          removeNovuBranding: false,
          isDevelopmentMode: false,
          maxSnoozeDurationHours: 24,
          contextKeys: [],
        },
      });
    }
    if (path === '/inbox/notifications') {
      return respond(200, { data: [notification], hasMore: false, filter: {} });
    }
    if (path === '/inbox/preferences') {
      return respond(200, { data: [{ level: 'global', enabled: true, channels: { in_app: true } }] });
    }
    if (path.startsWith('/inbox/topics/')) {
      return new Response(null, { status: 204 });
    }

    return respond(200, { data: [] });
  });

  return {
    fetchMock,
    calls,
    setTokenRouteStatus: (status: number) => {
      tokenRouteStatus = status;
    },
    holdTokenRoute: () => {
      held = new Promise((resolve) => {
        release = () => {
          held = undefined;
          resolve();
        };
      });
    },
    releaseTokenRoute: () => release(),
  };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

type Mounted = 'Notifications' | 'Preferences' | 'GroupedPreferences' | 'SubscriptionPreferences';

const mount = (mounted: Mounted) => {
  const name = mounted === 'GroupedPreferences' ? 'Preferences' : mounted;
  const novuUI = new NovuUI({
    options: { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT },
    preferenceGroups:
      mounted === 'GroupedPreferences' ? [{ name: 'Billing', filter: { workflowIds: ['invoice'] } }] : undefined,
  });
  const element = document.createElement('div');
  document.body.appendChild(element);
  const props = name === 'SubscriptionPreferences' ? { topicKey: 'release-notes' } : {};
  novuUI.mountComponent({ name, element, props: props as never });

  return { novuUI, element };
};

const EMPTY_STATES = [
  'notifications.emptyNotice',
  'preferences.emptyNotice',
  'subscription.preferences.notSubscribed.header',
  'subscription.preferences.empty.header',
];

const shown = (element: HTMLElement, key: string) => element.querySelector(`[data-localization="${key}"]`) !== null;
const showsAnEmptyState = (element: HTMLElement) => EMPTY_STATES.some((key) => shown(element, key));
const retryButton = (element: HTMLElement) =>
  element.querySelector<HTMLButtonElement>('[data-localization="signInFailed.retry"]');

describe('Inbox components on a token session whose sign-in failed', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // jsdom has neither; the list observes its end and a preference row its height.
    const NoopObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    vi.stubGlobal('IntersectionObserver', NoopObserver);
    vi.stubGlobal('ResizeObserver', NoopObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each([
    ['Notifications', 'Your order shipped'],
    ['Preferences', 'Global Preferences'],
    ['GroupedPreferences', 'Global Preferences'],
    ['SubscriptionPreferences', 'Subscribe'],
  ] as const)(
    '%s shows an error instead of its empty state, and "Try again" signs in at once and loads it',
    async (name, loadedText) => {
      const backend = createBackend();
      backend.setTokenRouteStatus(500);
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount(name);

      await vi.waitFor(() => expect(retryButton(element)).not.toBeNull());
      expect(shown(element, 'signInFailed.notice')).toBe(true);
      expect(showsAnEmptyState(element)).toBe(false);
      expect(backend.calls).toEqual(['token-route']);

      // Within the cooldown: the click itself signs in, instead of waiting for the next call after 10 s.
      backend.setTokenRouteStatus(200);
      retryButton(element)?.click();

      await vi.waitFor(() => expect(element.textContent).toContain(loadedText));
      expect(backend.calls.slice(0, 3)).toEqual(['token-route', 'token-route', '/inbox/session']);
      expect(retryButton(element)).toBeNull();

      novuUI.unmount();
    }
  );

  it('shows neither the empty state nor the error while the retried sign-in runs', async () => {
    const backend = createBackend();
    backend.setTokenRouteStatus(500);
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('Notifications');
    await vi.waitFor(() => expect(retryButton(element)).not.toBeNull());

    backend.setTokenRouteStatus(200);
    backend.holdTokenRoute();
    retryButton(element)?.click();
    await settle();

    expect(showsAnEmptyState(element)).toBe(false);
    expect(retryButton(element)).toBeNull();

    backend.releaseTokenRoute();
    await vi.waitFor(() => expect(element.textContent).toContain('Your order shipped'));

    novuUI.unmount();
  });

  it('shows the error again, after one more token-route call, when "Try again" fails too', async () => {
    const backend = createBackend();
    backend.setTokenRouteStatus(500);
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('Notifications');
    await vi.waitFor(() => expect(retryButton(element)).not.toBeNull());

    retryButton(element)?.click();
    await vi.waitFor(() => expect(retryButton(element)).not.toBeNull());
    await settle();

    expect(backend.calls).toEqual(['token-route', 'token-route']);
    expect(showsAnEmptyState(element)).toBe(false);

    novuUI.unmount();
  });

  it('stays signed out, with no error and no retry, when the token route refuses the user', async () => {
    const backend = createBackend();
    backend.setTokenRouteStatus(401);
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('Notifications');

    await vi.waitFor(() => expect(shown(element, 'notifications.emptyNotice')).toBe(true));
    expect(retryButton(element)).toBeNull();
    expect(backend.calls).toEqual(['token-route']);

    novuUI.unmount();
  });
});

describe('Inbox components when the app switches context with changeContext', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const NoopObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    vi.stubGlobal('IntersectionObserver', NoopObserver);
    vi.stubGlobal('ResizeObserver', NoopObserver);
    vi.stubGlobal(
      'WebSocket',
      class extends EventTarget {
        readyState = 0;
        close() {}
        send() {}
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  /** A token route that mints for the tenant it is asked for; the API answers with that tenant's data. */
  const createTenantBackend = () => {
    const unread: Record<string, number> = { acme: 3, globex: 1 };
    const heldLists = new Map<string, Promise<void>>();
    const releases = new Map<string, () => void>();
    const tenantOfBearer = (init?: RequestInit) => {
      const bearer = ((init?.headers as Record<string, string> | undefined)?.Authorization ?? '').replace(
        'Bearer ',
        ''
      );

      return JSON.parse(atob(bearer.split('.')[1])).tenant as string;
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith(TOKEN_ENDPOINT)) {
        const { context } = JSON.parse(String(init?.body)) as { context?: { tenant?: string } };

        return respond(200, { token: `login:${context?.tenant}` });
      }
      const path = new URL(url).pathname.replace(/^\/v1/, '');
      if (path === '/inbox/session') {
        const tenant = (JSON.parse(String(init?.body)) as { subscriberToken: string }).subscriberToken.slice(6);
        const token = `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ subscriberId: 'dana', tenant, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

        return respond(200, {
          data: {
            token,
            unreadCount: { total: unread[tenant] ?? 0, severity: {} },
            removeNovuBranding: false,
            isDevelopmentMode: false,
            maxSnoozeDurationHours: 24,
            contextKeys: [`tenant:${tenant}`],
          },
        });
      }
      const tenant = tenantOfBearer(init);
      if (path === '/inbox/notifications/count') {
        const filters = JSON.parse(new URL(url).searchParams.get('filters') ?? '[]') as Array<{ severity?: string }>;

        return respond(200, {
          data: filters.map((filter) => ({
            count: !filter.severity || filter.severity === 'none' ? (unread[tenant] ?? 0) : 0,
            filter,
          })),
        });
      }
      if (path === '/inbox/notifications') {
        await heldLists.get(tenant);

        return respond(200, {
          data: [{ ...notification, id: `${tenant}_n`, subject: `${tenant} invoice` }],
          hasMore: false,
          filter: {},
        });
      }

      return respond(200, { data: [] });
    });

    return {
      fetchMock,
      holdList: (tenant: string) =>
        heldLists.set(
          tenant,
          new Promise((resolve) => {
            releases.set(tenant, () => {
              heldLists.delete(tenant);
              resolve();
            });
          })
        ),
      releaseList: (tenant: string) => releases.get(tenant)?.(),
    };
  };

  it("stops showing the old context's notifications and bell count at the switch, and shows the new context's once loaded", async () => {
    const backend = createTenantBackend();
    vi.stubGlobal('fetch', backend.fetchMock);
    const novuUI = new NovuUI({
      options: { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT, context: { tenant: 'acme' } },
    });
    const element = document.createElement('div');
    document.body.appendChild(element);
    const bell = document.createElement('span');
    novuUI.mountComponent({
      name: 'Inbox',
      element,
      props: {
        open: true,
        renderBell: (el: HTMLDivElement, unreadCount: { total: number }) => {
          el.textContent = `bell:${unreadCount.total}`;
          bell.textContent = el.textContent;

          return () => {};
        },
      } as never,
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain('acme invoice'));
    await vi.waitFor(() => expect(bell.textContent).toBe('bell:3'));

    backend.holdList('globex');
    void novuUI.stores.novu().changeContext({ context: { tenant: 'globex' } });
    await settle();

    expect(document.body.textContent).not.toContain('acme invoice');
    expect(bell.textContent).toBe('bell:1');

    backend.releaseList('globex');
    await vi.waitFor(() => expect(document.body.textContent).toContain('globex invoice'));
    expect(document.body.textContent).not.toContain('acme invoice');

    novuUI.unmount();
  });

  it("stops showing the old context's notifications and bell count as soon as changeContext is called, while the new context signs in", async () => {
    const backend = createTenantBackend();
    vi.stubGlobal('fetch', backend.fetchMock);
    const novuUI = new NovuUI({
      options: { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT, context: { tenant: 'acme' } },
    });
    const element = document.createElement('div');
    document.body.appendChild(element);
    const bell = document.createElement('span');
    novuUI.mountComponent({
      name: 'Inbox',
      element,
      props: {
        open: true,
        renderBell: (el: HTMLDivElement, unreadCount: { total: number }) => {
          el.textContent = `bell:${unreadCount.total}`;
          bell.textContent = el.textContent;

          return () => {};
        },
      } as never,
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain('acme invoice'));
    await vi.waitFor(() => expect(bell.textContent).toBe('bell:3'));

    let releaseRoute = () => {};
    const routeHeld = new Promise<void>((resolve) => {
      releaseRoute = resolve;
    });
    const answer = backend.fetchMock.getMockImplementation();
    backend.fetchMock.mockImplementation(async (input, init) => {
      if (String(input).startsWith(TOKEN_ENDPOINT)) {
        await routeHeld;
      }

      return answer?.(input, init) as Promise<Response>;
    });
    void novuUI.stores.novu().changeContext({ context: { tenant: 'globex' } });
    await settle();

    expect(document.body.textContent).not.toContain('acme invoice');
    expect(bell.textContent).toBe('bell:0');

    releaseRoute();
    await vi.waitFor(() => expect(document.body.textContent).toContain('globex invoice'));
    await vi.waitFor(() => expect(bell.textContent).toBe('bell:1'));

    novuUI.unmount();
  });
});
