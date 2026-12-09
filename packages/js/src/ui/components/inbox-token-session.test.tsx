import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NovuUI } from '../novuUI';

const TOKEN_ENDPOINT = '/api/novu-token';

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const sessionJwt = () =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ subscriberId: 'user_1', exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

const respond = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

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

/** The customer's token route (its answer switchable) and Novu's API, recording what the Inbox asked for. */
const createBackend = () => {
  let tokenRouteStatus = 200;
  const calls: string[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith(TOKEN_ENDPOINT)) {
      calls.push('token-route');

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

    return respond(200, { data: [] });
  });

  return {
    fetchMock,
    calls,
    setTokenRouteStatus: (status: number) => {
      tokenRouteStatus = status;
    },
  };
};

const flush = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

const mount = (name: 'Notifications' | 'Preferences') => {
  const novuUI = new NovuUI({ options: { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT } });
  const element = document.createElement('div');
  document.body.appendChild(element);
  novuUI.mountComponent({ name, element, props: {} });

  return { novuUI, element };
};

const retryButton = (element: HTMLElement) =>
  [...element.querySelectorAll('button')].find((button) => button.textContent === 'Try again');

describe('Inbox on a token session whose sign-in failed', () => {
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
  ] as const)(
    '%s shows an error instead of its empty state, and "Try again" signs in and loads it once the token route works',
    async (name, loadedText) => {
      const backend = createBackend();
      backend.setTokenRouteStatus(500);
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount(name);

      await flush();
      expect(element.textContent).not.toContain('Quiet for now');
      expect(element.textContent).not.toContain('No notification specific preferences yet');
      expect(element.textContent).toContain("Notifications can't load right now.");
      expect(backend.calls).toEqual(['token-route']);

      backend.setTokenRouteStatus(200);
      retryButton(element)?.click();
      await flush();

      expect(backend.calls.slice(0, 3)).toEqual(['token-route', 'token-route', '/inbox/session']);
      expect(element.textContent).toContain(loadedText);
      expect(retryButton(element)).toBeUndefined();

      novuUI.unmount();
    }
  );

  it('stays signed out, with no error and no retry, when the token route refuses the user', async () => {
    const backend = createBackend();
    backend.setTokenRouteStatus(401);
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('Notifications');

    await flush();
    expect(element.textContent).not.toContain("Notifications can't load right now.");
    expect(retryButton(element)).toBeUndefined();
    expect(backend.calls).toEqual(['token-route']);

    novuUI.unmount();
  });
});
