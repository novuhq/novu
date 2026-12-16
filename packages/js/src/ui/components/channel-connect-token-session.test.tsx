import type { ComponentProps } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NovuOptions } from '../../types';
import { NovuError, SubscriberTokenRequiredError } from '../../utils/errors';
import { NovuUI } from '../novuUI';
import { TOOLTIP_OPEN_DELAY_MS } from './primitives/Tooltip/TooltipRoot';
import type { novuComponents } from './Renderer';

const TOKEN_ENDPOINT = '/api/novu-token';

const toBase64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const sessionJwt = (claims: Record<string, unknown>) =>
  `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

type Request = { method: string; path: string; search: URLSearchParams; body?: Record<string, unknown> };

const createBackend = ({
  contextKeys = ['tenant:acme'],
  connection,
}: {
  contextKeys?: string[];
  /** What the connection lookup returns; absent, it answers 404. */
  connection?: Record<string, unknown>;
} = {}) => {
  const requests: Request[] = [];
  let tokenRouteStatus = 200;
  let sessions = 0;
  let rejectNext = false;
  let releaseSession: () => void = () => {};
  const sessionGate = new Promise<void>((resolve) => {
    releaseSession = resolve;
  });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(TOKEN_ENDPOINT)) {
      return tokenRouteStatus === 200
        ? json({ token: 'login-token' })
        : ({ ok: false, status: tokenRouteStatus, json: async () => ({ message: 'down' }) } as unknown as Response);
    }
    if (url.includes('/inbox/session')) {
      await sessionGate;
      sessions += 1;

      return json({
        data: {
          token: sessionJwt({ subscriberId: 'user_1', contextKeys, n: sessions }),
          unreadCount: { total: 0, severity: {} },
          removeNovuBranding: false,
          isDevelopmentMode: false,
          maxSnoozeDurationHours: 24,
          contextKeys,
        },
      });
    }

    const parsed = new URL(url);
    requests.push({
      method: init?.method ?? 'GET',
      path: parsed.pathname.replace(/^\/v1/, ''),
      search: parsed.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });

    if (rejectNext) {
      rejectNext = false;

      return { ok: false, status: 401, json: async () => ({ message: 'expired' }) } as unknown as Response;
    }
    if (parsed.pathname.endsWith('/oauth') || parsed.pathname.endsWith('/channel-endpoints/link')) {
      return json({ data: { url: 'https://slack.com/oauth/v2/authorize?state=abc' } });
    }
    if (parsed.pathname.includes('/channel-connections/')) {
      if (init?.method === 'DELETE') {
        return { ok: true, status: 204, json: async () => undefined } as unknown as Response;
      }
      if (connection) {
        return json({ data: connection });
      }

      return { ok: false, status: 404, json: async () => ({ message: 'Not found' }) } as unknown as Response;
    }

    return json({ data: [], hasMore: false });
  });

  return {
    fetchMock,
    requests,
    releaseSession,
    sessionCount: () => sessions,
    rejectNextRequest: () => {
      rejectNext = true;
    },
    setTokenRouteStatus: (status: number) => {
      tokenRouteStatus = status;
    },
  };
};

const flush = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

const TOKEN_OPTIONS: NovuOptions = { applicationIdentifier: 'app', getToken: async () => 'login-token' };
const TOKEN_ENDPOINT_OPTIONS: NovuOptions = { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT };

const mount = <
  T extends
    | 'SlackConnectButton'
    | 'MsTeamsConnectButton'
    | 'SlackLinkUser'
    | 'MsTeamsLinkUser'
    | 'TelegramConnectButton'
    | 'ConnectChat',
>(
  name: T,
  props: ComponentProps<(typeof novuComponents)[T]>,
  options: NovuOptions = TOKEN_OPTIONS
) => {
  const novuUI = new NovuUI({ options });
  const element = document.createElement('div');
  document.body.appendChild(element);
  novuUI.mountComponent({ name, element, props });

  return { novuUI, element };
};

const findButton = (element: HTMLElement) => {
  const button = element.querySelector('button');
  if (!button) {
    throw new Error('no button rendered');
  }

  return button;
};

describe('channel connect components on a token session', () => {
  let openSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    openSpy = vi.fn();
    vi.stubGlobal('open', openSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it.each([
    ['SlackConnectButton', 'chconn-slack-default-user_1'],
    ['MsTeamsConnectButton', 'chconn-msteams-default-user_1'],
  ] as const)('%s reads and connects the signed-in subscriber connection, with no hash', async (name, expectedId) => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount(name, { integrationIdentifier: 'slack-int' });

    await flush();
    backend.releaseSession();
    await flush();

    const lookups = backend.requests.filter((r) => r.method === 'GET' && r.path.includes('/channel-connections/'));
    expect(lookups.map((r) => r.path)).toEqual([`/inbox/channel-connections/${expectedId}`]);

    findButton(element).click();
    await flush();

    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-connections/oauth');
    expect(oauth?.body).toMatchObject({ connectionIdentifier: expectedId, connectionMode: 'subscriber' });
    expect(oauth?.body).not.toHaveProperty('contextHash');
    expect(oauth?.body).not.toHaveProperty('subscriberHash');
    expect(openSpy).toHaveBeenCalledWith(
      'https://slack.com/oauth/v2/authorize?state=abc',
      '_blank',
      'noopener,noreferrer'
    );

    novuUI.unmount();
  });

  const connectComponents = [
    ['SlackConnectButton', 'Connected'],
    ['MsTeamsConnectButton', 'Connected'],
    ['ConnectChat', 'Disconnect'],
  ] as const;

  it.each(connectComponents)(
    '%s disconnects its connection when clicked while connected',
    async (name, connectedLabel) => {
      const backend = createBackend({ connection: { identifier: 'conn-1', integrationIdentifier: 'chat-int' } });
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount(name, { integrationIdentifier: 'chat-int', connectionIdentifier: 'conn-1' });

      await flush();
      backend.releaseSession();
      await flush();

      expect(findButton(element).textContent).toContain(connectedLabel);
      findButton(element).click();
      await flush();

      const deletes = backend.requests.filter((r) => r.method === 'DELETE');
      expect(deletes.map((r) => r.path)).toEqual(['/inbox/channel-connections/conn-1']);

      novuUI.unmount();
    }
  );

  it.each(connectComponents)(
    '%s offers to connect, and never disconnects, a connection that belongs to another integration',
    async (name, connectedLabel) => {
      const backend = createBackend({ connection: { identifier: 'conn-1', integrationIdentifier: 'other-int' } });
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount(name, { integrationIdentifier: 'chat-int', connectionIdentifier: 'conn-1' });

      await flush();
      backend.releaseSession();
      await flush();

      expect(findButton(element).textContent).not.toContain(connectedLabel);
      findButton(element).click();
      await flush();

      const oauth = backend.requests.find((r) => r.path === '/inbox/channel-connections/oauth');
      expect(oauth?.body).toMatchObject({ integrationIdentifier: 'chat-int', connectionIdentifier: 'conn-1' });
      expect(backend.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);

      novuUI.unmount();
    }
  );

  it('SlackLinkUser lists and links the signed-in subscriber connection, with no hash', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackLinkUser', { integrationIdentifier: 'slack-int' });

    await flush();
    backend.releaseSession();
    await flush();

    const lists = backend.requests.filter((r) => r.method === 'GET' && r.path === '/inbox/channel-endpoints');
    expect(lists.map((r) => r.search.get('connectionIdentifier'))).toEqual(['chconn-slack-default-user_1']);

    findButton(element).click();
    await flush();

    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-endpoints/oauth');
    expect(oauth?.body).toMatchObject({
      connectionIdentifier: 'chconn-slack-default-user_1',
      subscriberId: 'user_1',
    });
    expect(oauth?.body).not.toHaveProperty('contextHash');
    expect(oauth?.body).not.toHaveProperty('subscriberHash');

    novuUI.unmount();
  });

  it('SlackLinkUser does not look its endpoint up again when the session renews for the same subscriber', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI } = mount('SlackLinkUser', { integrationIdentifier: 'slack-int' });

    await flush();
    backend.releaseSession();
    await flush();
    backend.rejectNextRequest();
    await novuUI.stores.novu().channelEndpoints.list({ integrationIdentifier: 'slack-int' });
    await flush();

    expect(backend.sessionCount()).toBe(2);
    const componentLists = backend.requests.filter(
      (r) => r.path === '/inbox/channel-endpoints' && r.search.get('connectionIdentifier') !== null
    );
    expect(componentLists).toHaveLength(1);

    novuUI.unmount();
  });

  it('SlackConnectButton in shared mode connects when the token carries a context', async () => {
    const backend = createBackend({ contextKeys: ['tenant:acme'] });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackConnectButton', {
      integrationIdentifier: 'slack-int',
      connectionMode: 'shared',
    });

    await flush();
    backend.releaseSession();
    await flush();

    const button = findButton(element);
    expect(button.disabled).toBe(false);
    button.click();
    await flush();

    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-connections/oauth');
    expect(oauth?.body).toMatchObject({ connectionMode: 'shared' });
    expect(oauth?.body).not.toHaveProperty('contextHash');

    novuUI.unmount();
  });

  it('SlackConnectButton in shared mode sends only the session context, not its context props', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackend({ contextKeys: ['tenant:acme'] });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackConnectButton', {
      integrationIdentifier: 'slack-int',
      connectionMode: 'shared',
      context: { tenant: 'globex' },
      contextHash: 'hash',
    });

    await flush();
    backend.releaseSession();
    await flush();
    findButton(element).click();
    await flush();

    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-connections/oauth');
    expect(oauth?.body).toMatchObject({ connectionMode: 'shared' });
    expect(oauth?.body).not.toHaveProperty('context');
    expect(oauth?.body).not.toHaveProperty('contextHash');

    novuUI.unmount();
    warn.mockRestore();
  });

  it('SlackConnectButton in shared mode stays misconfigured when the token carries no context', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackend({ contextKeys: [] });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackConnectButton', {
      integrationIdentifier: 'slack-int',
      connectionMode: 'shared',
    });

    await flush();
    backend.releaseSession();
    await flush();

    const button = findButton(element);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.click();
    await flush();
    expect(backend.requests.some((r) => r.path === '/inbox/channel-connections/oauth')).toBe(false);

    novuUI.unmount();
    warn.mockRestore();
  });

  it('warns once per component that a context prop is ignored, naming the context the token carries', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackend({ contextKeys: ['tenant:acme'] });
    vi.stubGlobal('fetch', backend.fetchMock);
    const first = mount('SlackConnectButton', { integrationIdentifier: 'slack-int', context: { tenant: 'globex' } });
    const second = mount('SlackConnectButton', { integrationIdentifier: 'slack-int', context: { tenant: 'globex' } });
    const linkUser = mount('MsTeamsLinkUser', { integrationIdentifier: 'teams-int', context: { tenant: 'globex' } });

    await flush();
    expect(warn).not.toHaveBeenCalled();
    backend.releaseSession();
    await flush();
    backend.rejectNextRequest();
    await first.novuUI.stores.novu().channelEndpoints.list({ integrationIdentifier: 'slack-int' });
    await flush();

    const ignored = warn.mock.calls.map(([message]) => String(message)).filter((m) => m.includes('ignored'));
    expect(ignored).toEqual([
      "[Novu] SlackConnectButton: context is ignored with a token source; the connection uses the session's context (tenant:acme).",
      "[Novu] MsTeamsLinkUser: context is ignored with a token source; the connection uses the session's context (tenant:acme).",
    ]);

    for (const { novuUI } of [first, second, linkUser]) {
      novuUI.unmount();
    }
    warn.mockRestore();
  });

  it('SlackConnectButton in shared mode stays misconfigured with only a context prop when the token carries none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackend({ contextKeys: [] });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackConnectButton', {
      integrationIdentifier: 'slack-int',
      connectionMode: 'shared',
      context: { tenant: 'globex' },
      contextHash: 'hash',
    });

    await flush();
    backend.releaseSession();
    await flush();

    const button = findButton(element);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.click();
    await flush();
    expect(backend.requests.some((r) => r.path === '/inbox/channel-connections/oauth')).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      '[Novu] SlackConnectButton: context, contextHash are ignored with a token source; the session has no context.'
    );
    expect(warn).toHaveBeenCalledWith(
      '[Novu] SlackConnectButton: "context" is required when connectionMode is "shared". Sign in with a token that ' +
        'carries a context (set context on NovuProvider so your token route can mint one).'
    );
    const messages = warn.mock.calls.map(([message]) => String(message));
    expect(messages.some((message) => message.includes('Provide it via the context prop'))).toBe(false);

    button.dispatchEvent(new MouseEvent('mouseenter'));
    await flush(TOOLTIP_OPEN_DELAY_MS + 50);
    expect(document.body.textContent).toContain(
      'Missing context. Sign in with a token that carries a context (set context on NovuProvider so your token route can mint one).'
    );
    expect(document.body.textContent).not.toContain('provide a context prop');

    novuUI.unmount();
    warn.mockRestore();
  });

  it.each([
    {
      name: 'SlackConnectButton' as const,
      onError: 'onConnectError',
      action: '/inbox/channel-connections/oauth',
      lookup: (r: Request) => r.path === '/inbox/channel-connections/chconn-slack-default-user_1',
    },
    {
      name: 'MsTeamsConnectButton' as const,
      onError: 'onConnectError',
      action: '/inbox/channel-connections/oauth',
      lookup: (r: Request) => r.path === '/inbox/channel-connections/chconn-msteams-default-user_1',
    },
    {
      name: 'SlackLinkUser' as const,
      onError: 'onLinkError',
      action: '/inbox/channel-endpoints/oauth',
      lookup: (r: Request) => r.search.get('connectionIdentifier') === 'chconn-slack-default-user_1',
    },
    {
      name: 'MsTeamsLinkUser' as const,
      onError: 'onLinkError',
      action: '/inbox/channel-endpoints/oauth',
      lookup: (r: Request) => r.search.get('connectionIdentifier') === 'chconn-msteams-default-user_1',
    },
    {
      name: 'TelegramConnectButton' as const,
      onError: 'onConnectError',
      action: '/inbox/channel-endpoints/link',
      lookup: (r: Request) => r.search.get('providerId') === 'telegram' && r.search.get('subscriberId') === 'user_1',
    },
    {
      name: 'ConnectChat' as const,
      onError: 'onConnectError',
      action: '/inbox/channel-connections/oauth',
      lookup: (r: Request) => r.path === '/inbox/channel-connections/chat-conn',
      props: { connectionIdentifier: 'chat-conn' },
    },
  ])(
    '$name reports a token route that answers 500, signs in again on click, and connects on the next click',
    async ({ name, onError, action, lookup, props }) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const backend = createBackend();
      backend.setTokenRouteStatus(500);
      backend.releaseSession();
      vi.stubGlobal('fetch', backend.fetchMock);
      const onErrorSpy = vi.fn();
      const { novuUI, element } = mount(
        name,
        { integrationIdentifier: 'chat-int', ...props, [onError]: onErrorSpy } as never,
        TOKEN_ENDPOINT_OPTIONS
      );

      await flush();
      const button = findButton(element);
      expect(button.disabled).toBe(false);
      expect(onErrorSpy).toHaveBeenCalledTimes(1);
      expect(onErrorSpy.mock.calls[0][0]).toBeInstanceOf(NovuError);
      expect(String(onErrorSpy.mock.calls[0][0])).toContain('answered 500');
      expect(backend.requests).toEqual([]);

      backend.setTokenRouteStatus(200);
      button.click();
      await flush();

      expect(backend.sessionCount()).toBe(1);
      expect(backend.requests.filter(lookup)).toHaveLength(1);
      expect(backend.requests.some((r) => r.path === action)).toBe(false);

      findButton(element).click();
      await flush();

      expect(backend.requests.some((r) => r.path === action)).toBe(true);
      expect(onErrorSpy).toHaveBeenCalledTimes(1);

      novuUI.unmount();
      warn.mockRestore();
    }
  );

  it('reports a failed sign-in once, also when its props change and other components mount', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackend();
    backend.setTokenRouteStatus(500);
    vi.stubGlobal('fetch', backend.fetchMock);
    const onConnectError = vi.fn();
    const { novuUI, element } = mount(
      'SlackConnectButton',
      { integrationIdentifier: 'slack-int', onConnectError },
      TOKEN_ENDPOINT_OPTIONS
    );
    await flush();
    expect(onConnectError).toHaveBeenCalledTimes(1);

    const replacement = vi.fn();
    novuUI.mountComponent({
      name: 'SlackConnectButton',
      element,
      props: { integrationIdentifier: 'slack-int', onConnectError: replacement },
    });
    const other = document.createElement('div');
    document.body.appendChild(other);
    novuUI.mountComponent({ name: 'TelegramConnectButton', element: other, props: { integrationIdentifier: 'tg' } });
    await flush();

    expect(onConnectError).toHaveBeenCalledTimes(1);
    expect(replacement).not.toHaveBeenCalled();

    novuUI.unmount();
    warn.mockRestore();
  });

  it('every button on the page shows the retry one click started, and asks the token route once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackend();
    backend.setTokenRouteStatus(500);
    vi.stubGlobal('fetch', backend.fetchMock);
    const novuUI = new NovuUI({ options: TOKEN_ENDPOINT_OPTIONS });
    const elements = (['SlackConnectButton', 'MsTeamsConnectButton', 'TelegramConnectButton'] as const).map((name) => {
      const element = document.createElement('div');
      document.body.appendChild(element);
      novuUI.mountComponent({ name, element, props: { integrationIdentifier: 'chat-int' } });

      return element;
    });
    await flush();
    const tokenRouteCalls = () =>
      backend.fetchMock.mock.calls.filter(([url]) => String(url).startsWith(TOKEN_ENDPOINT));
    const callsAfterOutage = tokenRouteCalls().length;
    expect(elements.map((element) => element.querySelector('button') !== null)).toEqual([true, true, true]);

    backend.setTokenRouteStatus(200);
    findButton(elements[0]).click();
    await flush(0);

    expect(elements.map((element) => element.querySelector('button'))).toEqual([null, null, null]);
    backend.releaseSession();
    await flush();

    expect(tokenRouteCalls().length).toBe(callsAfterOutage + 1);
    expect(backend.sessionCount()).toBe(1);
    expect(elements.map((element) => findButton(element).textContent)).toEqual([
      'Connect Slack',
      'Connect MS Teams',
      'Connect Telegram',
    ]);

    novuUI.unmount();
    warn.mockRestore();
  });

  it('SlackConnectButton reports a click after the token route refused the user as signed out', async () => {
    const backend = createBackend();
    backend.setTokenRouteStatus(401);
    backend.releaseSession();
    vi.stubGlobal('fetch', backend.fetchMock);
    const onConnectError = vi.fn();
    const { novuUI, element } = mount(
      'SlackConnectButton',
      { integrationIdentifier: 'slack-int', onConnectError },
      TOKEN_ENDPOINT_OPTIONS
    );

    await flush();
    expect(onConnectError).not.toHaveBeenCalled();
    findButton(element).click();
    await flush();

    expect(onConnectError).toHaveBeenCalledTimes(1);
    expect(onConnectError.mock.calls[0][0]).toMatchObject({ name: 'SignedOutError' });
    expect(backend.sessionCount()).toBe(0);
    expect(backend.requests).toEqual([]);

    novuUI.unmount();
  });

  it('SlackConnectButton shows the sign-in the app started after a sign-out, and reports no error on a click during it', async () => {
    const backend = createBackend();
    backend.setTokenRouteStatus(401);
    vi.stubGlobal('fetch', backend.fetchMock);
    const onConnectError = vi.fn();
    const { novuUI, element } = mount(
      'SlackConnectButton',
      { integrationIdentifier: 'slack-int', onConnectError },
      TOKEN_ENDPOINT_OPTIONS
    );
    await flush();
    expect(novuUI.stores.novu().isSignedOut).toBe(true);

    backend.setTokenRouteStatus(200);
    const signingIn = novuUI.stores.novu().signIn();
    await flush();
    element.querySelector('button')?.click();
    await flush();

    expect(element.querySelector('button')).toBeNull();
    expect(onConnectError).not.toHaveBeenCalled();

    backend.releaseSession();
    await signingIn;
    await flush();

    expect(findButton(element).textContent).toBe('Connect Slack');
    expect(onConnectError).not.toHaveBeenCalled();

    novuUI.unmount();
  });

  it('connect components with a hash use their context prop and do not warn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = createBackend({ contextKeys: [] });
    vi.stubGlobal('fetch', backend.fetchMock);
    const hashOptions: NovuOptions = { applicationIdentifier: 'app', subscriber: 'user_1', subscriberHash: 'sub-hash' };
    const { novuUI, element } = mount(
      'SlackConnectButton',
      {
        integrationIdentifier: 'slack-int',
        connectionMode: 'shared',
        context: { tenant: 'globex' },
        contextHash: 'hash',
      },
      hashOptions
    );
    const linkUser = mount(
      'SlackLinkUser',
      { integrationIdentifier: 'slack-int', context: { tenant: 'globex' } },
      hashOptions
    );

    await flush();
    backend.releaseSession();
    await flush();

    const button = findButton(element);
    expect(button.disabled).toBe(false);
    button.click();
    await flush();
    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-connections/oauth');
    expect(oauth?.body).toMatchObject({ context: { tenant: 'globex' }, contextHash: 'hash' });
    expect(warn).not.toHaveBeenCalled();

    novuUI.unmount();
    linkUser.novuUI.unmount();
    warn.mockRestore();
  });
});

describe('channel connect components when the environment requires subscriber tokens and the app signs in with a hash', () => {
  const HASH_OPTIONS: NovuOptions = { applicationIdentifier: 'app', subscriber: 'user_1', subscriberHash: 'sub-hash' };
  const refusingFetch = (isDevelopmentMode: boolean) => {
    const requests: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(new URL(url).pathname.replace(/^\/v1/, ''));

      return url.includes('/inbox/session')
        ? ({
            ok: false,
            status: 403,
            json: async () => ({
              statusCode: 403,
              error: 'subscriber_token_required',
              message: 'This environment requires signed subscriber tokens.',
              isDevelopmentMode,
            }),
          } as unknown as Response)
        : json({ data: [], hasMore: false });
    });

    return { fetchMock, requests };
  };

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('open', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each([
    ['SlackConnectButton', 'onConnectError', {}],
    ['MsTeamsConnectButton', 'onConnectError', {}],
    ['TelegramConnectButton', 'onConnectError', {}],
    ['ConnectChat', 'onConnectError', { connectionIdentifier: 'chat-conn' }],
    ['SlackLinkUser', 'onLinkError', {}],
    ['MsTeamsLinkUser', 'onLinkError', {}],
  ] as const)(
    '%s in Development is disabled and says what to do, without reporting an error',
    async (name, onError, props) => {
      const backend = refusingFetch(true);
      vi.stubGlobal('fetch', backend.fetchMock);
      const onErrorSpy = vi.fn();
      const { novuUI, element } = mount(
        name,
        { integrationIdentifier: 'chat-int', ...props, [onError]: onErrorSpy } as never,
        HASH_OPTIONS
      );

      await vi.waitFor(() => expect(novuUI.stores.novu().sessionState.kind).toBe('refused'));
      await flush();
      const button = findButton(element);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      const form = document.createElement('form');
      const onSubmit = vi.fn((event: Event) => event.preventDefault());
      form.addEventListener('submit', onSubmit);
      element.replaceWith(form);
      form.appendChild(element);
      button.click();
      expect(onSubmit).not.toHaveBeenCalled();
      button.focus();
      expect(document.activeElement).toBe(button);
      await flush(TOOLTIP_OPEN_DELAY_MS + 50);

      expect(document.querySelector('[data-localization="subscriberTokenRequired.title"]')).not.toBeNull();
      expect(document.querySelector('[data-localization="subscriberTokenRequired.description"]')).not.toBeNull();
      expect(document.querySelector('[data-localization="subscriberTokenRequired.link"]')).toBeNull();
      expect(backend.requests).toEqual(['/inbox/session']);

      novuUI.unmount();
    }
  );

  it('SlackConnectButton in Production stays enabled and reports a SubscriberTokenRequiredError', async () => {
    const backend = refusingFetch(false);
    vi.stubGlobal('fetch', backend.fetchMock);
    const onConnectError = vi.fn();
    const { novuUI, element } = mount(
      'SlackConnectButton',
      { integrationIdentifier: 'slack-int', onConnectError },
      HASH_OPTIONS
    );

    await vi.waitFor(() => expect(onConnectError).toHaveBeenCalledTimes(1));
    const error = onConnectError.mock.calls[0][0];
    expect(error).toBeInstanceOf(SubscriberTokenRequiredError);
    expect(error.isDevelopmentMode).toBe(false);
    expect(findButton(element).disabled).toBe(false);
    expect(document.body.textContent).not.toContain('Subscriber token required');

    novuUI.unmount();
  });
});
