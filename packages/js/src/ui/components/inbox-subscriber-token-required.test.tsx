import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NovuOptions } from '../../types';
import { SubscriberTokenRequiredError } from '../../utils/errors';
import { NovuUI } from '../novuUI';

const DOCS_URL = 'https://docs.novu.co/platform/inbox/prepare-for-production';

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

const REFUSAL = {
  error: 'subscriber_token_required',
  message: 'This environment requires signed subscriber tokens, and this session has none.',
};

const createBackend = ({ isDevelopmentMode }: { isDevelopmentMode?: boolean }) => {
  let refusing = true;
  let refusingBearer = false;
  let held: Promise<void> | undefined;
  const sessionRequests: unknown[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('/api/novu-token')) {
      return respond(200, { token: 'login-token' });
    }
    const path = new URL(url).pathname.replace(/^\/v1/, '');
    if (path === '/inbox/session') {
      const body = JSON.parse(String(init?.body));
      sessionRequests.push(body);
      await held;
      if (refusing && !body.subscriberToken) {
        return respond(403, {
          statusCode: 403,
          ...REFUSAL,
          ...(isDevelopmentMode === undefined ? {} : { isDevelopmentMode }),
        });
      }

      return respond(200, {
        data: {
          token: sessionJwt(),
          unreadCount: { total: 1, severity: {} },
          removeNovuBranding: false,
          isDevelopmentMode: isDevelopmentMode === true,
          maxSnoozeDurationHours: 24,
          contextKeys: [],
        },
      });
    }
    if (refusingBearer) {
      return respond(401, { statusCode: 401, ...REFUSAL });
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
    sessionRequests,
    acceptSessions: () => {
      refusing = false;
    },
    refuseBearer: (refuse: boolean) => {
      refusingBearer = refuse;
    },
    holdSessions: () => {
      let release = () => {};
      held = new Promise((resolve) => {
        release = resolve;
      });

      return () => {
        held = undefined;
        release();
      };
    },
  };
};

type Mounted = 'Notifications' | 'Preferences' | 'SubscriptionPreferences';

const HASH: NovuOptions = { applicationIdentifier: 'app', subscriber: 'user_1', subscriberHash: 'hash' };
const NO_PROOF: NovuOptions = { applicationIdentifier: 'app', subscriber: 'user_1' };
const TOKEN: NovuOptions = { applicationIdentifier: 'app', tokenEndpoint: '/api/novu-token' };

const mount = (name: Mounted, options: NovuOptions) => {
  const novuUI = new NovuUI({ options });
  const element = document.createElement('div');
  document.body.appendChild(element);
  const props = name === 'SubscriptionPreferences' ? { topicKey: 'release-notes' } : {};
  novuUI.mountComponent({ name, element, props: props as never });

  return { novuUI, element };
};

const shown = (element: HTMLElement, key: string) => element.querySelector(`[data-localization="${key}"]`) !== null;
const retryButton = (element: HTMLElement) =>
  element.querySelector<HTMLButtonElement>('[data-localization="signInFailed.retry"]');
const docsLink = (element: HTMLElement) =>
  element.querySelector<HTMLAnchorElement>('[data-localization="subscriberTokenRequired.link"]');
const EMPTY_STATES = [
  'notifications.emptyNotice',
  'preferences.emptyNotice',
  'subscription.preferences.notSubscribed.header',
  'subscription.preferences.empty.header',
];
const showsAnEmptyState = (element: HTMLElement) => EMPTY_STATES.some((key) => shown(element, key));
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

const LOADED_TEXT: Record<Mounted, string> = {
  Notifications: 'Your order shipped',
  Preferences: 'Global Preferences',
  SubscriptionPreferences: 'Subscribe',
};

describe('Inbox components when the environment requires subscriber tokens and the app signs in without one', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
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

  describe.each([
    ['a hash', HASH],
    ['no proof', NO_PROOF],
  ])('signing in with %s', (_, options) => {
    it.each(['Notifications', 'Preferences', 'SubscriptionPreferences'] as const)(
      '%s in Development tells the developer what to do, and "Try again" loads it once the server accepts',
      async (name) => {
        const backend = createBackend({ isDevelopmentMode: true });
        vi.stubGlobal('fetch', backend.fetchMock);
        const { novuUI, element } = mount(name, options);

        await vi.waitFor(() => expect(docsLink(element)).not.toBeNull());
        expect(docsLink(element)?.href).toBe(DOCS_URL);
        expect(shown(element, 'subscriberTokenRequired.title')).toBe(true);
        expect(shown(element, 'subscriberTokenRequired.description')).toBe(true);
        expect(shown(element, 'signInFailed.notice')).toBe(false);
        expect(showsAnEmptyState(element)).toBe(false);
        expect(element.querySelector('[class*="__skeleton"]')).toBeNull();
        expect(backend.sessionRequests).toHaveLength(1);

        backend.acceptSessions();
        retryButton(element)?.click();

        await vi.waitFor(() => expect(element.textContent).toContain(LOADED_TEXT[name]));
        expect(backend.sessionRequests).toHaveLength(2);
        expect(docsLink(element)).toBeNull();

        novuUI.unmount();
      }
    );

    it.each([
      ['false', false],
      ['missing', undefined],
    ])('Notifications in Production (isDevelopmentMode %s) shows only "Can\'t load right now."', async (_, isDev) => {
      const backend = createBackend({ isDevelopmentMode: isDev });
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount('Notifications', options);

      await vi.waitFor(() => expect(shown(element, 'signInFailed.notice')).toBe(true));
      expect(retryButton(element)).not.toBeNull();
      expect(docsLink(element)).toBeNull();
      expect(element.textContent).not.toContain('tokenEndpoint');
      expect(showsAnEmptyState(element)).toBe(false);

      novuUI.unmount();
    });
  });

  it.each(['Notifications', 'Preferences'] as const)(
    '%s shows neither notice nor empty state while "Try again" runs',
    async (name) => {
      const backend = createBackend({ isDevelopmentMode: true });
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount(name, HASH);
      await vi.waitFor(() => expect(docsLink(element)).not.toBeNull());

      const release = backend.holdSessions();
      retryButton(element)?.click();
      await settle();

      expect(backend.sessionRequests).toHaveLength(2);
      expect(showsAnEmptyState(element)).toBe(false);
      expect(docsLink(element)).toBeNull();

      release();
      novuUI.unmount();
    }
  );

  it('does not ask for a session again on its own after a refusal', async () => {
    const backend = createBackend({ isDevelopmentMode: true });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('Notifications', HASH);
    await vi.waitFor(() => expect(docsLink(element)).not.toBeNull());

    await novuUI.stores.novu().notifications.list();
    await settle();

    expect(backend.sessionRequests).toHaveLength(1);

    novuUI.unmount();
  });

  it('a hash session the server refuses on every call shows the notice, asks for no session on its own, and "Try again" signs in again', async () => {
    const backend = createBackend({ isDevelopmentMode: true });
    backend.acceptSessions();
    backend.refuseBearer(true);
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('Notifications', HASH);

    await vi.waitFor(() => expect(docsLink(element)).not.toBeNull());
    expect(showsAnEmptyState(element)).toBe(false);
    const { error } = await novuUI.stores.novu().notifications.list({ useCache: false });
    await settle();

    expect(error).toBeInstanceOf(SubscriberTokenRequiredError);
    expect(backend.sessionRequests).toHaveLength(1);

    backend.refuseBearer(false);
    retryButton(element)?.click();

    await vi.waitFor(() => expect(element.textContent).toContain('Your order shipped'));
    expect(backend.sessionRequests).toHaveLength(2);
    expect(docsLink(element)).toBeNull();

    novuUI.unmount();
  });

  it.each([
    ['a hash', HASH],
    ['a token', TOKEN],
  ])('a setup with %s that signs in shows its data and no notice', async (_, options) => {
    const backend = createBackend({ isDevelopmentMode: true });
    backend.acceptSessions();
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('Notifications', options);

    await vi.waitFor(() => expect(element.textContent).toContain('Your order shipped'));
    expect(docsLink(element)).toBeNull();
    expect(retryButton(element)).toBeNull();

    novuUI.unmount();
  });

  it.each([
    ['Development', true, true],
    ['Production', false, false],
  ])('the Inbox in %s shows the Development footer after a refusal: %s', async (_, isDevelopmentMode, shows) => {
    const backend = createBackend({ isDevelopmentMode });
    vi.stubGlobal('fetch', backend.fetchMock);
    const novuUI = new NovuUI({ options: HASH });
    const element = document.createElement('div');
    document.body.appendChild(element);
    novuUI.mountComponent({ name: 'Inbox', element, props: { open: true } as never });

    await vi.waitFor(() => expect(novuUI.stores.novu().sessionState.kind).toBe('refused'));
    await settle();

    expect(element.textContent?.includes('Development mode')).toBe(shows);

    novuUI.unmount();
  });

  const mountSubscriptionButton = () => {
    const novuUI = new NovuUI({ options: HASH });
    const element = document.createElement('div');
    document.body.appendChild(element);
    novuUI.mountComponent({ name: 'SubscriptionButton', element, props: { topicKey: 'release-notes' } as never });

    return { novuUI, button: () => element.querySelector<HTMLButtonElement>('button') };
  };
  const tooltipTitle = () => document.querySelector('[data-localization="subscriberTokenRequired.title"]');

  it('the Subscribe button in Development is disabled and its tooltip says what to do', async () => {
    vi.stubGlobal('fetch', createBackend({ isDevelopmentMode: true }).fetchMock);
    const { novuUI, button } = mountSubscriptionButton();

    await vi.waitFor(() => expect(novuUI.stores.novu().sessionState.kind).toBe('refused'));
    await settle();
    expect(button()?.getAttribute('aria-disabled')).toBe('true');
    const form = document.createElement('form');
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener('submit', onSubmit);
    const host = button()?.closest('div[id], body > div') ?? document.body.lastElementChild;
    host?.replaceWith(form);
    if (host) {
      form.appendChild(host);
    }
    button()?.click();
    expect(onSubmit).not.toHaveBeenCalled();
    button()?.focus();
    expect(document.activeElement).toBe(button());

    await vi.waitFor(() => expect(tooltipTitle()).not.toBeNull());
    expect(docsLink(document.body)).toBeNull();

    novuUI.unmount();
  });

  it('the Subscribe button in Production stays enabled with no tooltip', async () => {
    vi.stubGlobal('fetch', createBackend({ isDevelopmentMode: false }).fetchMock);
    const { novuUI, button } = mountSubscriptionButton();

    await vi.waitFor(() => expect(novuUI.stores.novu().sessionState.kind).toBe('refused'));
    await vi.waitFor(() => expect(button()?.disabled).toBe(false));
    button()?.dispatchEvent(new MouseEvent('mouseenter'));
    await settle();

    expect(tooltipTitle()).toBeNull();

    novuUI.unmount();
  });
});
