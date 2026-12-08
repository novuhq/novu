import type { ComponentProps } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NovuOptions } from '../../types';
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
  connections = {},
  listed = [],
}: {
  contextKeys?: string[];
  /** What a lookup by any name returns; absent, a name missing from `connections` answers 404. */
  connection?: Record<string, unknown>;
  /** What a lookup by one of these names returns. */
  connections?: Record<string, Record<string, unknown>>;
  /** What listing the connections of an integration returns. */
  listed?: Record<string, unknown>[];
} = {}) => {
  const requests: Request[] = [];
  let sessions = 0;
  let rejectNext = false;
  let sessionContextKeys = contextKeys;
  let releaseSession: () => void = () => {};
  const sessionGate = new Promise<void>((resolve) => {
    releaseSession = resolve;
  });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(TOKEN_ENDPOINT)) {
      return json({ token: 'login-token' });
    }
    if (url.includes('/inbox/session')) {
      await sessionGate;
      sessions += 1;

      return json({
        data: {
          token: sessionJwt({ subscriberId: 'user_1', contextKeys: sessionContextKeys, n: sessions }),
          unreadCount: { total: 0, severity: {} },
          removeNovuBranding: false,
          isDevelopmentMode: false,
          maxSnoozeDurationHours: 24,
          contextKeys: sessionContextKeys,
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
    if (parsed.pathname.endsWith('/oauth')) {
      return json({ data: { url: 'https://slack.com/oauth/v2/authorize?state=abc' } });
    }
    if (parsed.pathname.endsWith('/channel-connections')) {
      return json({ data: listed, hasMore: false });
    }
    if (parsed.pathname.includes('/channel-connections/')) {
      if (init?.method === 'DELETE') {
        return { ok: true, status: 204, json: async () => undefined } as unknown as Response;
      }
      const found = connections[decodeURIComponent(parsed.pathname.split('/').pop() ?? '')] ?? connection;
      if (found) {
        return json({ data: found });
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
    /** The context of the sessions started from now on, as after the app signs in to another tenant. */
    setSessionContextKeys: (keys: string[]) => {
      sessionContextKeys = keys;
    },
  };
};

const flush = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

const TOKEN_OPTIONS: NovuOptions = { applicationIdentifier: 'app', getToken: async () => 'login-token' };

const mount = <
  T extends 'SlackConnectButton' | 'MsTeamsConnectButton' | 'ConnectChat' | 'SlackLinkUser' | 'MsTeamsLinkUser',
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
    ['SlackConnectButton', 'chconn-slack'],
    ['MsTeamsConnectButton', 'chconn-msteams'],
  ] as const)(
    '%s looks up and connects the signed-in subscriber connection for its integration, with no hash',
    async (name, prefix) => {
      const backend = createBackend();
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount(name, { integrationIdentifier: 'slack-int' });

      await flush();
      backend.releaseSession();
      await flush();

      // Its integration's name first, then the one earlier versions gave every integration, then any name.
      const lookups = backend.requests.filter((r) => r.method === 'GET' && r.path.includes('/channel-connections/'));
      expect(lookups.map((r) => r.path)).toEqual([
        `/inbox/channel-connections/${prefix}-slack-int-user_1`,
        `/inbox/channel-connections/${prefix}-default-user_1`,
      ]);
      const list = backend.requests.find((r) => r.method === 'GET' && r.path === '/inbox/channel-connections');
      expect(Object.fromEntries(list?.search ?? [])).toEqual({
        integrationIdentifier: 'slack-int',
        connectionMode: 'subscriber',
        limit: '1',
      });

      findButton(element).click();
      await flush();

      const oauth = backend.requests.find((r) => r.path === '/inbox/channel-connections/oauth');
      expect(oauth?.body).toMatchObject({
        connectionIdentifier: `${prefix}-slack-int-user_1`,
        connectionMode: 'subscriber',
      });
      expect(oauth?.body).not.toHaveProperty('contextHash');
      expect(oauth?.body).not.toHaveProperty('subscriberHash');
      expect(openSpy).toHaveBeenCalledWith(
        'https://slack.com/oauth/v2/authorize?state=abc',
        '_blank',
        'noopener,noreferrer'
      );

      novuUI.unmount();
    }
  );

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

  it.each(connectComponents)(
    "%s shows the subscriber's connection on its integration under any name, and disconnects it",
    async (name, connectedLabel) => {
      const backend = createBackend({
        listed: [{ identifier: 'native-slack-org1-user1', integrationIdentifier: 'chat-int' }],
      });
      vi.stubGlobal('fetch', backend.fetchMock);
      const { novuUI, element } = mount(name, { integrationIdentifier: 'chat-int' });

      await flush();
      backend.releaseSession();
      await flush();

      expect(findButton(element).textContent).toContain(connectedLabel);
      findButton(element).click();
      await flush();

      const deletes = backend.requests.filter((r) => r.method === 'DELETE');
      expect(deletes.map((r) => r.path)).toEqual(['/inbox/channel-connections/native-slack-org1-user1']);

      novuUI.unmount();
    }
  );

  it('ConnectChat looks its connection up again after the session switches tenant', async () => {
    const listed: Record<string, unknown>[] = [{ identifier: 'native-slack-acme', integrationIdentifier: 'chat-int' }];
    const backend = createBackend({ contextKeys: ['tenant:acme'], listed });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('ConnectChat', { integrationIdentifier: 'chat-int' });

    await flush();
    backend.releaseSession();
    await flush();
    expect(findButton(element).textContent).toContain('Disconnect');

    // The next session belongs to another tenant, which has no connection on this integration.
    backend.setSessionContextKeys(['tenant:globex']);
    listed.length = 0;
    backend.rejectNextRequest();
    await novuUI.stores.novu().channelEndpoints.list({ integrationIdentifier: 'chat-int' });
    await flush();

    expect(backend.sessionCount()).toBe(2);
    expect(findButton(element).textContent).not.toContain('Disconnect');

    novuUI.unmount();
  });

  it('SlackConnectButton shows its connection once another component on the page finds it under its name', async () => {
    const connections: Record<string, Record<string, unknown>> = {};
    const backend = createBackend({ connections });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackConnectButton', { integrationIdentifier: 'slack-int' });

    await flush();
    backend.releaseSession();
    await flush();
    expect(findButton(element).textContent).toContain('Connect Slack');

    // What a second button for the same integration does once its connect finishes.
    connections['chconn-slack-slack-int-user_1'] = {
      identifier: 'chconn-slack-slack-int-user_1',
      integrationIdentifier: 'slack-int',
    };
    await novuUI.stores.novu().channelConnections.get({ identifier: 'chconn-slack-slack-int-user_1' });
    await flush();

    expect(findButton(element).textContent).toContain('Connected');

    novuUI.unmount();
  });

  it('SlackConnectButton shows a connection with the name earlier versions gave it, and disconnects it', async () => {
    const backend = createBackend({
      connections: {
        'chconn-slack-default-user_1': { identifier: 'chconn-slack-default-user_1', integrationIdentifier: 'chat-int' },
      },
    });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackConnectButton', { integrationIdentifier: 'chat-int' });

    await flush();
    backend.releaseSession();
    await flush();

    expect(findButton(element).textContent).toContain('Connected');
    findButton(element).click();
    await flush();

    const deletes = backend.requests.filter((r) => r.method === 'DELETE');
    expect(deletes.map((r) => r.path)).toEqual(['/inbox/channel-connections/chconn-slack-default-user_1']);

    novuUI.unmount();
  });

  it("SlackConnectButton leaves another integration's connection with the earlier name alone and connects its own", async () => {
    const backend = createBackend({
      connections: {
        'chconn-slack-default-user_1': { identifier: 'chconn-slack-default-user_1', integrationIdentifier: 'notify' },
      },
    });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackConnectButton', { integrationIdentifier: 'agent' });

    await flush();
    backend.releaseSession();
    await flush();

    expect(findButton(element).textContent).toContain('Connect Slack');
    findButton(element).click();
    await flush();

    // A name of its own, so the other integration's button keeps its connection.
    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-connections/oauth');
    expect(oauth?.body).toMatchObject({
      integrationIdentifier: 'agent',
      connectionIdentifier: 'chconn-slack-agent-user_1',
    });
    expect(backend.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);

    novuUI.unmount();
  });

  it('SlackLinkUser lists and links the signed-in subscriber connection, with no hash', async () => {
    const backend = createBackend();
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackLinkUser', { integrationIdentifier: 'slack-int' });

    await flush();
    backend.releaseSession();
    await flush();

    // No connection yet, so the name SlackConnectButton gives a new one.
    const lists = backend.requests.filter((r) => r.method === 'GET' && r.path === '/inbox/channel-endpoints');
    expect(lists.map((r) => r.search.get('connectionIdentifier'))).toEqual(['chconn-slack-slack-int-user_1']);

    findButton(element).click();
    await flush();

    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-endpoints/oauth');
    expect(oauth?.body).toMatchObject({
      connectionIdentifier: 'chconn-slack-slack-int-user_1',
      subscriberId: 'user_1',
    });
    expect(oauth?.body).not.toHaveProperty('contextHash');
    expect(oauth?.body).not.toHaveProperty('subscriberHash');

    novuUI.unmount();
  });

  it("SlackLinkUser links through the subscriber's connection on its integration", async () => {
    const backend = createBackend({
      listed: [{ identifier: 'native-slack-org1-user1', integrationIdentifier: 'slack-int' }],
    });
    vi.stubGlobal('fetch', backend.fetchMock);
    const { novuUI, element } = mount('SlackLinkUser', { integrationIdentifier: 'slack-int' });

    await flush();
    backend.releaseSession();
    await flush();

    const lists = backend.requests.filter((r) => r.method === 'GET' && r.path === '/inbox/channel-endpoints');
    expect(lists.map((r) => r.search.get('connectionIdentifier'))).toEqual(['native-slack-org1-user1']);

    findButton(element).click();
    await flush();

    const oauth = backend.requests.find((r) => r.path === '/inbox/channel-endpoints/oauth');
    expect(oauth?.body).toMatchObject({ connectionIdentifier: 'native-slack-org1-user1' });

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
    expect(button.disabled).toBe(true);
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
    expect(button.disabled).toBe(true);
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
