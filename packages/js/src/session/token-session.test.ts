import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakeSocketIo = vi.hoisted(() => {
  type Handler = (...args: unknown[]) => void;
  const create = () => {
    const handlers = new Map<string, Handler>();
    const managerHandlers = new Map<string, Handler>();
    const connectedWith: Array<string | undefined> = [];
    const openedWith: Array<string | undefined> = [];
    const socket = {
      handlers,
      managerHandlers,
      connectedWith,
      openedWith,
      // socket.io connects on creation
      connected: true,
      on: (event: string, handler: Handler) => handlers.set(event, handler),
      connect: () => {},
      // Like socket.io, a disconnect from the client reports itself.
      disconnect: () => handlers.get('disconnect')?.('io client disconnect'),
      io: {
        opts: {} as { query?: Record<string, string> },
        on: (event: string, handler: Handler) => managerHandlers.set(event, handler),
        reconnectionDelayMax: () => 10,
      },
    };

    return socket;
  };

  return {
    create,
    current: undefined as ReturnType<typeof create> | undefined,
    instances: [] as ReturnType<typeof create>[],
  };
});

vi.mock('socket.io-client', () => ({
  __esModule: true,
  default: vi.fn((_url: string, options: { query: Record<string, string> }) => {
    const socket = fakeSocketIo.create();
    socket.io.opts.query = options.query;
    socket.openedWith.push(options.query.token);
    // Like socket.io, a socket connects on creation and on connect(), and reports it once the server accepted.
    const accept = () => setTimeout(() => socket.handlers.get('connect')?.(), 0);
    socket.connect = () => {
      socket.connected = true;
      socket.connectedWith.push(socket.io.opts.query?.token);
      socket.openedWith.push(socket.io.opts.query?.token);
      accept();
    };
    const reportDisconnect = socket.disconnect;
    socket.disconnect = () => {
      socket.connected = false;
      reportDisconnect();
    };
    accept();
    fakeSocketIo.current = socket;
    fakeSocketIo.instances.push(socket);

    return socket;
  }),
}));

import { Novu } from '../novu';
import type { NovuOptions, StandardNovuOptions, TokenNovuOptions } from '../types';
import { NovuError, ReplacedSessionError, SignedOutError, SubscriptionNotAllowedError } from '../utils/errors';
import { RENEWAL_COOLDOWN_MS } from './session';
import { TOKEN_SOURCE_TIMEOUT_MS } from './token-source';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const TOKEN_ENDPOINT = 'https://customer.example.com/api/novu-token';

const toBase64Url = (value: object) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const NativeTextDecoder = TextDecoder;

const claimsOf = (token: string) => {
  const binary = atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'));

  return JSON.parse(new NativeTextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))));
};

const createJwt = (claims: Record<string, unknown>, expiresAtMs: number, typ = 'JWT') =>
  `${toBase64Url({ alg: 'HS256', typ })}.${toBase64Url({ ...claims, exp: Math.floor(expiresAtMs / 1000) })}.sig`;

const expOf = (token: string) => JSON.parse(atob(token.split('.')[1])).exp * 1000;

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
  url: string;

  constructor(url: string) {
    super();
    this.url = url;
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    }, 0);
  }

  send() {}

  close(code = 1000, reason = '') {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    setTimeout(() => this.dispatchEvent(Object.assign(new Event('close'), { code, reason, wasClean: true })), 0);
  }

  closeFromServer() {
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatchEvent(Object.assign(new Event('close'), { code: 4001, reason: 'session expired', wasClean: true }));
  }
}

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

type SessionBody = {
  applicationIdentifier?: string;
  subscriberToken?: string;
  subscriber?: unknown;
  subscriberHash?: string;
  context?: unknown;
  contextHash?: string;
  defaultSchedule?: unknown;
};

const createFakeBackend = ({ subscriberId = 'user_1', contextKeys = ['tenant:org_1'] } = {}) => {
  let now = Date.now();
  const state = {
    signedInUser: subscriberId as string | null,
    contextKeys,
    apiDelayMs: 0,
    apiBodyDelayMs: 0,
    apiCalls: [] as Array<{ path: string; subscriberId: string }>,
    loginTokens: [] as string[],
    sessionTokens: [] as string[],
    revoked: new Set<string>(),
    sessionBodies: [] as SessionBody[],
    tokenRequests: [] as RequestInit[],
    apiRequests: [] as string[],
    tokenEndpointStatus: 200,
    tokenEndpointDown: false,
    tokenEndpointHangs: false,
    grantHangs: false,
    tokenSignals: [] as AbortSignal[],
    sessionDelayMs: 0,
    tokenDelayMs: 0,
    loginTokenLifetimeMs: 10 * MINUTE_MS,
    clientClockAheadMs: 0,
    invalidLoginTokens: new Set<string>(),
    topicGrants: [] as string[],
    grantStatus: 200,
    grantDelayMs: 0,
    subscribeError: undefined as string | undefined,
    subscribeBodies: [] as Array<Record<string, unknown>>,
    /** When set, the token route mints for the context it is asked for, and list ids name that context. */
    contextFromRequest: false,
    /** The token route answers 403 for these tenants. */
    refusedTenants: new Set<string>(),
  };

  vi.spyOn(Date, 'now').mockImplementation(() => now + state.clientClockAheadMs);

  const json = (status: number, body: unknown) =>
    ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

  const mintLoginToken = (lifetimeMs = state.loginTokenLifetimeMs, context?: Record<string, string>) => {
    const token = createJwt(
      { sub: state.signedInUser, aud: 'novu', n: state.loginTokens.length + 1, ctx: context },
      now + lifetimeMs
    );
    state.loginTokens.push(token);

    return token;
  };

  const mintTopicGrant = (topicKey: string) => {
    const grant = createJwt(
      { sub: state.signedInUser, aud: 'novu', topic: topicKey },
      now + MINUTE_MS,
      'novu-subscriber-topic-grant+jwt'
    );
    state.topicGrants.push(grant);

    return grant;
  };

  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === TOKEN_ENDPOINT) {
      state.tokenRequests.push(init);
      if (state.tokenEndpointDown) {
        throw new TypeError('Failed to fetch');
      }
      const { topicKey, context } = JSON.parse(init.body as string) as {
        topicKey?: string;
        context?: Record<string, string>;
      };
      if (state.tokenEndpointHangs || (topicKey && state.grantHangs)) {
        const signal = init.signal;
        if (signal) {
          state.tokenSignals.push(signal);
        }

        return new Promise<Response>((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        );
      }
      if (topicKey) {
        await wait(state.grantDelayMs);
        return state.grantStatus === 200
          ? json(200, { token: mintTopicGrant(topicKey) })
          : json(state.grantStatus, { message: 'not your topic' });
      }
      const signedInUser = state.signedInUser;
      await wait(state.tokenDelayMs);
      if (state.tokenEndpointStatus !== 200) {
        return json(state.tokenEndpointStatus, { message: 'nope' });
      }
      if (signedInUser === null) {
        return json(401, { message: 'not signed in' });
      }
      if (context?.tenant && state.refusedTenants.has(context.tenant)) {
        return json(403, { message: 'not your tenant' });
      }
      const token = mintLoginToken(state.loginTokenLifetimeMs, context);

      return json(200, { token, expiresAt: new Date(expOf(token)).toISOString() });
    }

    if (url.includes('/inbox/session')) {
      const body = JSON.parse(init.body as string) as SessionBody;
      state.sessionBodies.push(body);
      await wait(state.sessionDelayMs);
      const loginToken = body.subscriberToken;
      if (!loginToken && body.subscriber) {
        const token = createJwt(
          { subscriberId: (body.subscriber as { subscriberId: string }).subscriberId, iat: Math.floor(now / 1000) },
          now + HOUR_MS
        );
        state.sessionTokens.push(token);

        return json(200, { data: { token, contextKeys: [], unreadCount: { total: 0, severity: {} } } });
      }
      if (loginToken && state.invalidLoginTokens.has(loginToken)) {
        return json(400, { statusCode: 400, message: 'Please provide a valid HMAC hash' });
      }
      if (!loginToken || now >= expOf(loginToken)) {
        return json(401, { statusCode: 401, error: 'subscriber_token_expired' });
      }
      const requested = claimsOf(loginToken).ctx as Record<string, string> | undefined;
      const contextKeys =
        state.contextFromRequest && requested
          ? Object.entries(requested).map(([type, id]) => `${type}:${id}`)
          : state.contextKeys;
      const token = createJwt(
        {
          subscriberId: claimsOf(loginToken).sub,
          contextKeys,
          iat: Math.floor(now / 1000),
          n: state.sessionTokens.length + 1,
        },
        expOf(loginToken)
      );
      state.sessionTokens.push(token);

      return json(200, { data: { token, contextKeys, unreadCount: { total: 0, severity: {} } } });
    }

    const token = ((init.headers as Record<string, string>).Authorization ?? '').replace(/^Bearer /, '');
    state.apiRequests.push(token);
    if (!state.sessionTokens.includes(token) || state.revoked.has(token) || now >= expOf(token)) {
      return json(401, { message: 'Unauthorized', statusCode: 401 });
    }
    const caller = claimsOf(token).subscriberId as string;
    const owner = state.contextFromRequest
      ? `${caller}@${(claimsOf(token).contextKeys as string[]).join(',')}`
      : caller;
    const path = new URL(url).pathname;
    state.apiCalls.push({ path, subscriberId: caller });
    if (path.includes('/subscriptions')) {
      const body = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
      if (init.method === 'POST') {
        state.subscribeBodies.push(body);
        if (state.subscribeError) {
          return json(403, { statusCode: 403, message: 'Forbidden', error: state.subscribeError });
        }
      }

      return json(200, {
        data: init.method === 'GET' ? [] : { id: 'sub_1', identifier: 'ticket-sub', preferences: [] },
      });
    }
    await wait(state.apiDelayMs);
    const bodyDelayMs = state.apiBodyDelayMs;
    const body = { data: [{ id: `${owner}_notification` }], hasMore: false, filter: {} };

    return {
      ok: true,
      status: 200,
      json: async () => {
        await wait(bodyDelayMs);

        return body;
      },
    } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);

  return {
    state,
    mintLoginToken,
    mintTopicGrant,
    advanceTime: (ms: number) => {
      now += ms;
    },
  };
};

const createNovu = (options: Partial<NovuOptions> = {}) =>
  new Novu({
    applicationIdentifier: 'app',
    tokenEndpoint: TOKEN_ENDPOINT,
    defaultSchedule: { isEnabled: true },
    useCache: false,
    socketOptions: { minReconnectionDelay: 10, maxReconnectionDelay: 20 },
    ...options,
  } as NovuOptions);

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  FakeWebSocket.instances = [];
  fakeSocketIo.current = undefined;
  fakeSocketIo.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('signing in with a token endpoint', () => {
  it('exchanges a token from the endpoint for a session, without sending a subscriber', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();

    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests).toHaveLength(1);
    expect(backend.state.tokenRequests[0]).toMatchObject({ method: 'POST', credentials: 'include', body: '{}' });
    expect(backend.state.sessionBodies).toEqual([
      {
        applicationIdentifier: 'app',
        subscriberToken: backend.state.loginTokens[0],
        defaultSchedule: { isEnabled: true },
      },
    ]);
    expect(backend.state.apiRequests).toEqual([backend.state.sessionTokens[0]]);
  });

  it.each([
    { subscriberId: 'user_42', contextKeys: ['tenant:org_9', 'app:web'], contextKey: 'app:web,tenant:org_9' },
    { subscriberId: 'józef', contextKeys: ['tenant:org_1'], contextKey: 'tenant:org_1' },
  ])(
    'reads subscriber $subscriberId and its context from the session the token opened',
    async ({ subscriberId, contextKeys, contextKey }) => {
      createFakeBackend({ subscriberId, contextKeys });
      const novu = createNovu();
      expect(novu.subscriberId).toBeUndefined();

      await novu.notifications.list();

      expect(novu.subscriberId).toBe(subscriberId);
      expect(novu.contextKey).toBe(contextKey);
    }
  );

  it('calls a getToken callback instead of an endpoint', async () => {
    const backend = createFakeBackend();
    const getToken = vi.fn(async () => backend.mintLoginToken());
    const novu = createNovu({ tokenEndpoint: undefined, getToken });

    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(backend.state.sessionBodies[0].subscriberToken).toBe(backend.state.loginTokens[0]);
  });

  it('uses the server-rendered initial token for the first session without calling the endpoint', async () => {
    const backend = createFakeBackend();
    const initialToken = backend.mintLoginToken();
    const novu = createNovu({ initialToken });

    await novu.notifications.list();

    expect(backend.state.tokenRequests).toHaveLength(0);
    expect(backend.state.sessionBodies[0].subscriberToken).toBe(initialToken);
  });

  it('skips an initial token that already expired', async () => {
    const backend = createFakeBackend();
    const initialToken = backend.mintLoginToken(-MINUTE_MS);
    const novu = createNovu({ initialToken });

    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests).toHaveLength(1);
    expect(backend.state.sessionBodies.map((body) => body.subscriberToken)).toEqual([backend.state.loginTokens[1]]);
  });

  it.each([
    {
      rejection: 'expired (401) while the browser clock thinks it is valid',
      reject: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.advanceTime(11 * MINUTE_MS);
        backend.state.clientClockAheadMs = -11 * MINUTE_MS;
      },
    },
    {
      rejection: 'invalid (400)',
      reject: (backend: ReturnType<typeof createFakeBackend>, initialToken: string) => {
        backend.state.invalidLoginTokens.add(initialToken);
      },
    },
  ])('falls back to the endpoint once when the server rejects the initial token as $rejection', async ({ reject }) => {
    const backend = createFakeBackend();
    const initialToken = backend.mintLoginToken();
    const novu = createNovu({ initialToken });
    reject(backend, initialToken);

    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests).toHaveLength(1);
    expect(backend.state.sessionBodies.map((body) => body.subscriberToken)).toEqual([
      initialToken,
      backend.state.loginTokens[1],
    ]);
  });
});

describe('keeping the session alive', () => {
  it('gets a new token a minute before the session expires, before sending the next request', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();
    await novu.notifications.list();

    backend.advanceTime(9 * MINUTE_MS + 30 * 1000);
    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.sessionBodies[1]).toEqual({
      applicationIdentifier: 'app',
      subscriberToken: backend.state.loginTokens[1],
    });
    expect(backend.state.apiRequests).toEqual([backend.state.sessionTokens[0], backend.state.sessionTokens[1]]);
  });

  it('shares one refresh between concurrent requests', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();
    await novu.notifications.list();

    backend.state.sessionDelayMs = 30;
    backend.advanceTime(HOUR_MS);
    const results = await Promise.all([
      novu.notifications.list(),
      novu.notifications.list(),
      novu.notifications.list(),
    ]);

    expect(results.map((result) => result.error)).toEqual([undefined, undefined, undefined]);
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.sessionBodies).toHaveLength(2);
  });

  it('gets a new token and retries once when the server rejects a token the browser thinks is valid', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();
    await novu.notifications.list();
    backend.state.revoked.add(backend.state.sessionTokens[0]);

    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.apiRequests).toEqual([
      backend.state.sessionTokens[0],
      backend.state.sessionTokens[0],
      backend.state.sessionTokens[1],
    ]);
  });

  it('returns a second 401 to the caller instead of refreshing again', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();
    await novu.notifications.list();
    const revokeEverything = { has: () => true } as unknown as Set<string>;
    backend.state.revoked = revokeEverything;

    const { error } = await novu.notifications.list();

    expect(error).toBeDefined();
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.apiRequests).toHaveLength(3);
  });
});

describe('on React Native, which has no TextDecoder before 0.88', () => {
  beforeEach(() => {
    vi.stubGlobal('TextDecoder', undefined);
  });

  it('reads the subscriber from the session and renews it a minute before it expires', async () => {
    const backend = createFakeBackend({ subscriberId: 'józef' });
    const novu = createNovu();
    await novu.notifications.list();

    expect(novu.subscriberId).toBe('józef');

    backend.advanceTime(9 * MINUTE_MS + 30 * 1000);
    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.apiRequests).toEqual([backend.state.sessionTokens[0], backend.state.sessionTokens[1]]);
  });
});

describe('refreshing before expiry on the server clock', () => {
  it.each([
    {
      scenario: 'the browser clock runs 10 minutes ahead',
      lifetimeMs: 5 * MINUTE_MS,
      aheadMs: 10 * MINUTE_MS,
      stepMs: 10_000,
    },
    { scenario: 'tokens last 15 seconds', lifetimeMs: 15_000, aheadMs: 0, stepMs: 1000 },
  ])('fetches one token for five calls when $scenario', async ({ lifetimeMs, aheadMs, stepMs }) => {
    const backend = createFakeBackend();
    backend.state.loginTokenLifetimeMs = lifetimeMs;
    backend.state.clientClockAheadMs = aheadMs;
    const novu = createNovu();

    for (let i = 0; i < 5; i += 1) {
      const { error } = await novu.notifications.list();
      expect(error).toBeUndefined();
      backend.advanceTime(stepMs);
    }

    expect(backend.state.tokenRequests).toHaveLength(1);
  });

  it('renews at most once in the last minute when the token source keeps returning the same token', async () => {
    const backend = createFakeBackend();
    const loginToken = backend.mintLoginToken();
    const novu = createNovu({ tokenEndpoint: undefined, getToken: async () => loginToken });
    await novu.notifications.list();

    backend.advanceTime(9 * MINUTE_MS);
    for (let i = 0; i < 11; i += 1) {
      await novu.notifications.list();
      backend.advanceTime(5000);
    }

    expect(backend.state.sessionTokens.length).toBeLessThanOrEqual(2);
  });
});

describe('when the token source fails', () => {
  it.each([
    {
      source: 'the endpoint answers 500',
      setup: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.state.tokenEndpointStatus = 500;

        return { options: {}, calls: () => backend.state.tokenRequests.length };
      },
    },
    {
      source: 'getToken throws',
      setup: () => {
        const getToken = vi.fn(async () => {
          throw new Error('signed out');
        });

        return { options: { tokenEndpoint: undefined, getToken }, calls: () => getToken.mock.calls.length };
      },
    },
  ])('returns an error from calls without retrying when $source at sign-in', async ({ setup }) => {
    const backend = createFakeBackend();
    const { options, calls } = setup(backend);
    const novu = createNovu(options);
    const sessionErrors: unknown[] = [];
    novu.on('session.initialize.resolved', ({ error }) => error && sessionErrors.push(error));

    const first = await novu.notifications.list();
    const second = await novu.notifications.list();
    await wait();

    expect(first.error).toBeInstanceOf(NovuError);
    expect(second.error).toBeInstanceOf(NovuError);
    expect(sessionErrors).toHaveLength(1);
    expect(calls()).toBe(1);
    expect(backend.state.sessionBodies).toHaveLength(0);
  });

  it('warns once, naming the route and its status, while the token endpoint keeps failing', async () => {
    const backend = createFakeBackend();
    backend.state.tokenEndpointStatus = 502;
    const novu = createNovu();

    await novu.notifications.list();
    backend.advanceTime(MINUTE_MS);
    await novu.notifications.list();

    const expected = `[Novu] The token endpoint ${TOKEN_ENDPOINT} answered 502. Calls fail until getting a token succeeds; the next call after 10 s tries again.`;
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(warn.mock.calls.filter(([message]: unknown[]) => message === expected)).toHaveLength(1);
  });

  it('signs in on the first call after the cooldown when the first token fetch failed with an outage', async () => {
    const backend = createFakeBackend();
    backend.state.tokenEndpointStatus = 500;
    const novu = createNovu();
    const first = await novu.notifications.list();
    backend.state.tokenEndpointStatus = 200;

    backend.advanceTime(5_000);
    const insideCooldown = await novu.notifications.list();
    expect([first.error, insideCooldown.error]).toEqual([expect.any(NovuError), expect.any(NovuError)]);
    expect(backend.state.tokenRequests).toHaveLength(1);

    backend.advanceTime(5_000);
    const results = await Promise.all([novu.notifications.list(), novu.notifications.count({})]);

    expect(results.map((result) => result.error)).toEqual([undefined, undefined]);
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.apiCalls.map((call) => call.subscriberId)).toEqual(['user_1', 'user_1']);
  });

  it('does not call the endpoint again for requests made soon after a renewal failed', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();
    await novu.notifications.list();
    backend.state.tokenEndpointStatus = 503;
    backend.advanceTime(HOUR_MS);
    const failed = await novu.notifications.list();
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.sessionBodies).toHaveLength(1);
    expect(failed.error?.originalError?.message).toMatch(/could not be renewed/);

    const results = await Promise.all([
      novu.notifications.list(),
      novu.notifications.count({}),
      novu.notifications.readAll(),
    ]);

    expect(results.map((result) => result.error)).toEqual([
      expect.any(NovuError),
      expect.any(NovuError),
      expect.any(NovuError),
    ]);
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.apiCalls).toHaveLength(1);
  });

  describe('when it never answers', () => {
    const hangingSources = [
      {
        source: 'the token endpoint',
        setup: (backend: ReturnType<typeof createFakeBackend>) => {
          backend.state.tokenEndpointHangs = true;

          return {
            options: {},
            reason: `The token endpoint ${TOKEN_ENDPOINT} did not answer within 10 s`,
            calls: () => backend.state.tokenRequests.length,
            recover: () => {
              backend.state.tokenEndpointHangs = false;
            },
          };
        },
      },
      {
        source: 'getToken',
        setup: (backend: ReturnType<typeof createFakeBackend>) => {
          let answers = false;
          const getToken = vi.fn(() =>
            answers ? Promise.resolve(backend.mintLoginToken()) : new Promise<string>(() => {})
          );

          return {
            options: { tokenEndpoint: undefined, getToken },
            reason: 'getToken did not answer within 10 s',
            calls: () => getToken.mock.calls.length,
            recover: () => {
              answers = true;
            },
          };
        },
      },
    ];

    type Clock = {
      backend: ReturnType<typeof createFakeBackend>;
      elapse: (ms: number) => Promise<void>;
      track: <T>(call: Promise<T>) => () => T | undefined;
    };
    const withFakeTimers = async (run: (clock: Clock) => Promise<void>) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
      try {
        const backend = createFakeBackend();
        const elapse = async (ms: number) => {
          backend.advanceTime(ms);
          await vi.advanceTimersByTimeAsync(ms);
        };
        const track = <T>(call: Promise<T>) => {
          let result: T | undefined;
          void call.then((value) => {
            result = value;
          });

          return () => result;
        };
        await run({ backend, elapse, track });
      } finally {
        vi.useRealTimers();
      }
    };

    it.each(hangingSources)(
      'fails calls after 10 s as an outage when $source hangs at sign-in, and signs in after the cooldown once it answers',
      ({ setup }) =>
        withFakeTimers(async ({ backend, elapse, track }) => {
          const { options, reason, calls, recover } = setup(backend);
          const novu = createNovu(options);
          const sessionErrors: unknown[] = [];
          novu.on('session.initialize.resolved', ({ error }) => sessionErrors.push(error));

          const list = track(novu.notifications.list());
          await elapse(TOKEN_SOURCE_TIMEOUT_MS - 100);
          expect(list()).toBeUndefined();
          expect(sessionErrors).toEqual([]);
          await elapse(100);

          expect(list()?.error).toBeInstanceOf(NovuError);
          expect(sessionErrors).toEqual([expect.objectContaining({ message: reason })]);
          expect(novu.isSignedOut).toBe(false);
          expect(warn.mock.calls).toEqual([
            [`[Novu] ${reason}. Calls fail until getting a token succeeds; the next call after 10 s tries again.`],
          ]);

          recover();
          const inCooldown = track(novu.notifications.list());
          await elapse(100);
          expect(inCooldown()?.error).toBeInstanceOf(NovuError);
          expect(calls()).toBe(1);

          await elapse(RENEWAL_COOLDOWN_MS);
          const afterCooldown = track(novu.notifications.list());
          await elapse(100);

          expect(afterCooldown()?.error).toBeUndefined();
          expect(afterCooldown()?.data?.notifications.map((notification) => notification.id)).toEqual([
            'user_1_notification',
          ]);
          expect(calls()).toBe(2);
          expect(sessionErrors).toEqual([expect.any(NovuError), undefined]);
        })
    );

    it('aborts the request to a token endpoint that hangs once it times out', () =>
      withFakeTimers(async ({ backend, elapse }) => {
        backend.state.tokenEndpointHangs = true;
        const novu = createNovu();
        void novu.notifications.list();
        await elapse(TOKEN_SOURCE_TIMEOUT_MS - 100);
        expect(backend.state.tokenSignals.map((signal) => signal.aborted)).toEqual([false]);

        await elapse(100);

        expect(backend.state.tokenSignals.map((signal) => signal.aborted)).toEqual([true]);
      }));

    it('keeps the user when the token source hangs at a renewal, and fails the call as an outage', () =>
      withFakeTimers(async ({ backend, elapse, track }) => {
        const novu = createNovu();
        const signedIn = track(novu.notifications.list());
        await elapse(100);
        expect(signedIn()?.error).toBeUndefined();
        backend.state.tokenEndpointHangs = true;
        backend.advanceTime(HOUR_MS);

        const renewed = track(novu.notifications.count({}));
        await elapse(TOKEN_SOURCE_TIMEOUT_MS);

        expect(renewed()?.error?.originalError?.message).toMatch(/could not be renewed/);
        expect(novu.isSignedOut).toBe(false);
        expect(novu.subscriberId).toBe('user_1');
      }));

    it('fails subscribing with SubscriptionNotAllowedError after 10 s when the grant request hangs', () =>
      withFakeTimers(async ({ backend, elapse, track }) => {
        backend.state.grantHangs = true;
        const novu = createNovu();
        const signedIn = track(novu.notifications.list());
        await elapse(100);
        expect(signedIn()?.error).toBeUndefined();

        const subscribe = track(novu.subscriptions.create({ topicKey: 'ticket:1' }));
        await elapse(TOKEN_SOURCE_TIMEOUT_MS - 100);
        expect(subscribe()).toBeUndefined();
        await elapse(100);

        expect(subscribe()?.error).toBeInstanceOf(SubscriptionNotAllowedError);
        expect(backend.state.subscribeBodies).toEqual([]);
        const after = track(novu.notifications.list());
        await elapse(100);
        expect(after()?.error).toBeUndefined();
      }));
  });

  it('tries one renewal again once the cooldown after a failed renewal is over', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();
    await novu.notifications.list();
    backend.state.tokenEndpointStatus = 503;
    backend.advanceTime(HOUR_MS);
    await novu.notifications.list();
    backend.state.tokenEndpointStatus = 200;

    backend.advanceTime(MINUTE_MS);
    const results = await Promise.all([novu.notifications.list(), novu.notifications.list()]);

    expect(results.map((result) => result.error)).toEqual([undefined, undefined]);
    expect(backend.state.tokenRequests).toHaveLength(3);
  });
});

describe('when the token endpoint signs in another user', () => {
  const switchToBob = async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu({ useCache: true });
    await novu.socket.connect();
    await novu.notifications.list();
    await wait();
    backend.state.signedInUser = 'bob';

    return { backend, novu };
  };

  it('drops the previous user cached data and reconnects the socket as the new user after expiry', async () => {
    const { backend, novu } = await switchToBob();

    backend.advanceTime(10 * MINUTE_MS);
    await novu.notifications.count({});
    await wait();
    const { data } = await novu.notifications.list();

    expect(data?.notifications.map((notification) => notification.id)).toEqual(['bob_notification']);
    const sockets = FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED);
    expect(sockets.map((ws) => claimsOf(new URL(ws.url).searchParams.get('token')!).subscriberId)).toEqual(['bob']);

    await novu.socket.disconnect();
  });

  it('has dropped the previous user cached data before telling listeners the new user signed in', async () => {
    const { backend, novu } = await switchToBob();
    expect(novu.notifications.cache.getAll({ limit: 10 })).toBeDefined();
    const seenOnResolve: Array<{ subscriberId?: string; cached: unknown }> = [];
    novu.on('session.initialize.resolved', ({ data }) => {
      if (data) {
        seenOnResolve.push({ subscriberId: novu.subscriberId, cached: novu.notifications.cache.getAll({ limit: 10 }) });
      }
    });

    backend.advanceTime(10 * MINUTE_MS);
    await novu.notifications.count({});

    expect(seenOnResolve).toEqual([{ subscriberId: 'bob', cached: undefined }]);

    await novu.socket.disconnect();
  });

  it('does not send a request started as the previous user after a refresh before expiry signed in the new user', async () => {
    const { backend, novu } = await switchToBob();
    backend.advanceTime(10 * MINUTE_MS);

    const { error } = await novu.notifications.readAll();

    expect(error).toBeInstanceOf(NovuError);
    expect(error?.originalError?.message).toMatch(/another subscriber/i);
    expect(backend.state.apiCalls.filter((call) => call.path.endsWith('/notifications/read'))).toEqual([]);
    expect(novu.subscriberId).toBe('bob');

    await novu.socket.disconnect();
  });

  it.each([
    { part: 'whole response', delay: 'apiDelayMs' },
    { part: 'body', delay: 'apiBodyDelayMs' },
  ] as const)(
    'drops a response to the previous user whose $part arrives after the new user signed in',
    async ({ delay }) => {
      const { backend, novu } = await switchToBob();
      novu.notifications.cache.clearAll();
      backend.state[delay] = 100;
      const aliceList = novu.notifications.list();
      await wait(10);
      backend.state[delay] = 0;
      backend.advanceTime(10 * MINUTE_MS);
      await novu.notifications.count({});
      expect(novu.subscriberId).toBe('bob');

      const { error } = await aliceList;
      const { data } = await novu.notifications.list();

      expect(error).toBeInstanceOf(NovuError);
      expect(data?.notifications.map((notification) => notification.id)).toEqual(['bob_notification']);

      await novu.socket.disconnect();
    }
  );

  it('treats a renewal into a different subscriber and context pair as another user, even if they read alike', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice:x', contextKeys: ['tenant:org'] });
    const novu = createNovu();
    await novu.notifications.list();
    backend.state.signedInUser = 'alice';
    backend.state.contextKeys = ['x:tenant:org'];
    backend.advanceTime(10 * MINUTE_MS);

    const { error } = await novu.notifications.readAll();

    expect(error).toBeInstanceOf(NovuError);
    expect(backend.state.apiCalls.filter((call) => call.path.endsWith('/notifications/read'))).toEqual([]);
    expect(novu.subscriberId).toBe('alice');
  });

  it('does not resend a request rejected for the previous user with the new user token', async () => {
    const { backend, novu } = await switchToBob();
    backend.state.revoked.add(backend.state.sessionTokens[0]);

    const { error } = await novu.notifications.readAll();

    expect(error).toBeDefined();
    expect(backend.state.apiCalls.filter((call) => call.path.endsWith('/notifications/read'))).toEqual([]);
    expect(novu.subscriberId).toBe('bob');

    await novu.socket.disconnect();
  });
});

const tokenOfUrl = (ws: FakeWebSocket) => new URL(ws.url).searchParams.get('token');

const closePartySocketFromServer = () =>
  FakeWebSocket.instances.find((ws) => ws.readyState !== FakeWebSocket.CLOSED)?.closeFromServer();

const transports = [
  {
    transport: 'PartySocket',
    options: {},
    serverClose: closePartySocketFromServer,
    reconnectAttempt: closePartySocketFromServer,
    liveToken: () => {
      const open = FakeWebSocket.instances.find((ws) => ws.readyState !== FakeWebSocket.CLOSED);

      return open && tokenOfUrl(open);
    },
    reconnectTokens: () => FakeWebSocket.instances.slice(1).map(tokenOfUrl),
    openConnections: () => FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED).length,
    connectionAttempts: () => FakeWebSocket.instances.length,
    openTokens: () => FakeWebSocket.instances.filter((ws) => ws.readyState === FakeWebSocket.OPEN).map(tokenOfUrl),
    sendUnseenCount: (unseenCount: number) =>
      FakeWebSocket.instances
        .find((ws) => ws.readyState === FakeWebSocket.OPEN)
        ?.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({ event: 'unseen_count_changed', data: { unseenCount } }),
          })
        ),
  },
  {
    transport: 'socket.io',
    options: { socketUrl: 'https://ws.self-hosted.example.com' },
    serverClose: () => fakeSocketIo.current?.handlers.get('disconnect')?.('io server disconnect'),
    reconnectAttempt: () => fakeSocketIo.current?.managerHandlers.get('reconnect_attempt')?.(),
    liveToken: () => fakeSocketIo.current?.io.opts.query?.token,
    reconnectTokens: () => fakeSocketIo.current?.connectedWith,
    openConnections: () => fakeSocketIo.instances.filter((socket) => socket.connected).length,
    connectionAttempts: () =>
      fakeSocketIo.instances.reduce((attempts, socket) => attempts + 1 + socket.connectedWith.length, 0),
    openTokens: () => (fakeSocketIo.instances.length === 1 ? [fakeSocketIo.current?.openedWith.at(-1)] : []),
    sendUnseenCount: (unseenCount: number) =>
      fakeSocketIo.current?.handlers.get('unseen_count_changed')?.({ unseenCount }),
  },
];

describe('the realtime socket with a token source', () => {
  it.each(
    transports.flatMap((transport) => [
      { ...transport, clock: 'on time', clockAheadMs: 0 },
      { ...transport, clock: '5 minutes behind', clockAheadMs: -5 * MINUTE_MS },
    ])
  )(
    'reconnects $transport once, with a new session, after the server closes it at expiry with the browser clock $clock',
    async (transport) => {
      const backend = createFakeBackend();
      backend.state.clientClockAheadMs = transport.clockAheadMs;
      const novu = createNovu(transport.options);
      await novu.socket.connect();
      await wait();
      expect(transport.liveToken()).toBe(backend.state.sessionTokens[0]);

      backend.advanceTime(10 * MINUTE_MS);
      transport.serverClose();
      await wait();

      expect(backend.state.tokenRequests).toHaveLength(2);
      expect(transport.reconnectTokens()).toEqual([backend.state.sessionTokens[1]]);

      await novu.socket.disconnect();
    }
  );

  it.each(transports)(
    'does not fetch a token per $transport reconnect when the browser clock runs 10 minutes ahead',
    async (transport) => {
      const backend = createFakeBackend();
      backend.state.loginTokenLifetimeMs = 5 * MINUTE_MS;
      backend.state.clientClockAheadMs = 10 * MINUTE_MS;
      const novu = createNovu(transport.options);
      await novu.socket.connect();
      await wait();

      for (let i = 0; i < 3; i += 1) {
        transport.reconnectAttempt();
        await wait();
      }

      expect(backend.state.tokenRequests).toHaveLength(1);
      expect(transport.liveToken()).toBe(backend.state.sessionTokens[0]);

      await novu.socket.disconnect();
    }
  );
});

describe('handing the socket over to a renewed session before it expires', () => {
  const aMinuteBeforeTenMinutes = {
    renewal: 'a minute before a 10 minute session expires',
    lifetimeMs: 10 * MINUTE_MS,
    checkedBeforeExpMs: 59_000,
  };
  const beforeThirtySeconds = {
    renewal: 'before a 30 second session expires',
    lifetimeMs: 30_000,
    checkedBeforeExpMs: 1000,
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ...transports.flatMap((transport) => [
      { ...transport, ...aMinuteBeforeTenMinutes, clock: 'on time', clockAheadMs: 0 },
      { ...transport, ...aMinuteBeforeTenMinutes, clock: '5 minutes behind', clockAheadMs: -5 * MINUTE_MS },
      { ...transport, ...beforeThirtySeconds, clock: 'on time', clockAheadMs: 0 },
    ]),
    {
      ...transports[1],
      renewal: 'after it reconnected inside the renewal window, before the renewal finished',
      lifetimeMs: 10 * MINUTE_MS,
      checkedBeforeExpMs: 1000,
      clock: 'on time',
      clockAheadMs: 0,
      reconnectInsideRenewalWindow: () => {
        const socket = fakeSocketIo.current;
        socket?.handlers.get('disconnect')?.('transport close');
        socket?.managerHandlers.get('reconnect_attempt')?.();
        socket?.connect();
      },
    },
  ])(
    'moves $transport to a new session $renewal and keeps delivering events, with the browser clock $clock',
    async (transport) => {
      const backend = createFakeBackend();
      backend.state.loginTokenLifetimeMs = transport.lifetimeMs;
      backend.state.clientClockAheadMs = transport.clockAheadMs;
      const elapse = async (ms: number) => {
        backend.advanceTime(ms);
        await vi.advanceTimersByTimeAsync(ms);
      };
      const serverNow = () => Date.now() - transport.clockAheadMs;
      const novu = createNovu(transport.options);
      const unseenCounts: number[] = [];
      novu.on('notifications.unseen_count_changed', ({ result }) => unseenCounts.push(result));
      await elapse(100);
      const firstSession = backend.state.sessionTokens[0];
      expect(transport.openTokens()).toEqual([firstSession]);

      if ('reconnectInsideRenewalWindow' in transport) {
        backend.state.sessionDelayMs = 5000;
        await elapse(expOf(firstSession) - serverNow() - 59_000);
        transport.reconnectInsideRenewalWindow();
        await elapse(100);
      }
      const socketEvents: string[] = [];
      novu.on('socket.disconnect.resolved', () => socketEvents.push('disconnect'));
      novu.on('socket.reconnect.resolved', () => socketEvents.push('reconnect'));
      await elapse(expOf(firstSession) - serverNow() - transport.checkedBeforeExpMs);

      expect(socketEvents).toEqual(['reconnect']);
      expect(backend.state.sessionTokens).toHaveLength(2);
      expect(transport.openTokens()).toEqual([backend.state.sessionTokens[1]]);
      transport.sendUnseenCount(4);
      expect(unseenCounts).toEqual([4]);

      await novu.socket.disconnect();
    }
  );
  it.each(transports)(
    'moves $transport to a new session before expiry when the token endpoint failed once at the handover',
    async (transport) => {
      const backend = createFakeBackend();
      const elapse = async (ms: number) => {
        backend.advanceTime(ms);
        await vi.advanceTimersByTimeAsync(ms);
      };
      const novu = createNovu(transport.options);
      novu.on('notifications.unseen_count_changed', () => {});
      await elapse(100);
      const firstSession = backend.state.sessionTokens[0];

      backend.state.tokenEndpointStatus = 503;
      await elapse(9 * MINUTE_MS);
      expect(backend.state.tokenRequests).toHaveLength(2);
      expect(transport.openTokens()).toEqual([firstSession]);

      backend.state.tokenEndpointStatus = 200;
      await elapse(expOf(firstSession) - Date.now() - 1000);

      expect(backend.state.sessionTokens).toHaveLength(2);
      expect(transport.openTokens()).toEqual([backend.state.sessionTokens[1]]);

      await novu.socket.disconnect();
    }
  );
  it.each(transports)(
    'moves $transport to a new session after expiry when the token source returned the same token at the early renewal',
    async (transport) => {
      const backend = createFakeBackend();
      const elapse = async (ms: number) => {
        backend.advanceTime(ms);
        await vi.advanceTimersByTimeAsync(ms);
      };
      const cachedToken = backend.mintLoginToken();
      const getToken = async () => (Date.now() < expOf(cachedToken) ? cachedToken : backend.mintLoginToken());
      const novu = createNovu({ ...transport.options, tokenEndpoint: undefined, getToken });
      novu.on('notifications.unseen_count_changed', () => {});
      await elapse(100);

      await elapse(expOf(cachedToken) - Date.now() - 61_000);
      await elapse(2000);
      expect(expOf(backend.state.sessionTokens.at(-1) as string)).toBe(expOf(cachedToken));

      await elapse(expOf(cachedToken) - Date.now());
      transport.serverClose();
      await elapse(30_000);

      const lastSession = backend.state.sessionTokens.at(-1) as string;
      expect(expOf(lastSession)).toBeGreaterThan(expOf(cachedToken));
      expect(transport.openTokens()).toEqual([lastSession]);

      await novu.socket.disconnect();
    }
  );

  it('reports the PartySocket reconnect when the app comes back while the socket moves to a renewed session', async () => {
    const backend = createFakeBackend();
    const elapse = async (ms: number) => {
      backend.advanceTime(ms);
      await vi.advanceTimersByTimeAsync(ms);
    };
    const novu = createNovu();
    const unseenCounts: number[] = [];
    novu.on('notifications.unseen_count_changed', ({ result }) => unseenCounts.push(result));
    await elapse(100);
    const firstSession = backend.state.sessionTokens[0];
    const [partySocket] = transports;
    const [firstSocket] = FakeWebSocket.instances;
    const closeForHandover = firstSocket.close.bind(firstSocket);
    let cameBack = false;
    firstSocket.close = (...args) => {
      closeForHandover(...args);
      // The app comes back while the handover is reopening the socket.
      cameBack = true;
      queueMicrotask(() => void novu.socket.reconnect());
    };
    const socketEvents: string[] = [];
    novu.on('socket.disconnect.resolved', () => socketEvents.push('disconnect'));
    novu.on('socket.reconnect.resolved', () => socketEvents.push('reconnect'));

    await elapse(expOf(firstSession) - Date.now() - 59_000);

    expect(cameBack).toBe(true);
    expect(socketEvents).toEqual(['reconnect']);
    expect(partySocket.openTokens()).toEqual([backend.state.sessionTokens[1]]);
    partySocket.sendUnseenCount(4);
    expect(unseenCounts).toEqual([4]);

    await novu.socket.disconnect();
  });
});

describe('reconnecting the socket when the app comes back', () => {
  it.each(transports)(
    'reopens the one $transport socket with a renewed token after the app was away past expiry',
    async (transport) => {
      const backend = createFakeBackend();
      const novu = createNovu(transport.options);
      const unseenCounts: number[] = [];
      novu.on('notifications.unseen_count_changed', ({ result }) => unseenCounts.push(result));
      await wait();
      expect(transport.liveToken()).toBe(backend.state.sessionTokens[0]);

      backend.advanceTime(HOUR_MS);
      const { error } = await novu.socket.reconnect();
      await wait();

      expect(error).toBeUndefined();
      expect(backend.state.tokenRequests).toHaveLength(2);
      expect(transport.liveToken()).toBe(backend.state.sessionTokens[1]);
      expect(transport.openConnections()).toBe(1);
      expect(transport.reconnectTokens()).toEqual([backend.state.sessionTokens[1]]);

      transport.sendUnseenCount(3);
      expect(unseenCounts).toEqual([3]);

      await novu.socket.disconnect();
    }
  );

  it('opens the PartySocket at once with a renewed token when the dropped socket waits out its retry delay', async () => {
    const backend = createFakeBackend();
    const retryDelayMs = 500;
    const novu = createNovu({
      socketOptions: { minReconnectionDelay: retryDelayMs, maxReconnectionDelay: retryDelayMs },
    });
    await novu.socket.connect();
    await wait();
    closePartySocketFromServer();
    backend.advanceTime(HOUR_MS);

    await novu.socket.reconnect();
    await wait();

    const [partySocket] = transports;
    expect(partySocket.openConnections()).toBe(1);
    expect(partySocket.liveToken()).toBe(backend.state.sessionTokens[1]);

    await wait(retryDelayMs);
    expect(partySocket.connectionAttempts()).toBe(2);

    await novu.socket.disconnect();
  });

  it.each(transports)('opens no $transport socket when none was open', async (transport) => {
    createFakeBackend();
    const novu = createNovu(transport.options);
    await novu.notifications.list();

    await novu.socket.reconnect();
    await wait();

    expect(transport.connectionAttempts()).toBe(0);
  });

  it.each(transports)('opens no $transport socket after it was disconnected', async (transport) => {
    createFakeBackend();
    const novu = createNovu(transport.options);
    await novu.socket.connect();
    await wait();
    await novu.socket.disconnect();
    await wait();
    const attemptsBefore = transport.connectionAttempts();

    await novu.socket.reconnect();
    await wait();

    expect(transport.connectionAttempts()).toBe(attemptsBefore);
    expect(transport.openConnections()).toBe(0);
  });
});

describe('several tabs waking up after the session expired', () => {
  it('refreshes only in tabs that make a request, once each', async () => {
    const backend = createFakeBackend();
    const tabs = [createNovu(), createNovu(), createNovu(), createNovu()];
    await Promise.all(tabs.map((tab) => tab.notifications.list()));
    expect(backend.state.tokenRequests).toHaveLength(4);

    backend.advanceTime(HOUR_MS);
    const [visible, other] = tabs;
    const results = await Promise.all([
      visible.notifications.list(),
      visible.notifications.list(),
      other.notifications.list(),
    ]);
    await wait();

    expect(results.map((result) => result.error)).toEqual([undefined, undefined, undefined]);
    expect(backend.state.tokenRequests).toHaveLength(6);
    expect(backend.state.sessionBodies).toHaveLength(6);
  });
});

describe('identity warnings', () => {
  it('warns once that subscriber props are ignored with a token source, and does not send them', async () => {
    const backend = createFakeBackend();
    const options = {
      subscriber: 'user_1',
      subscriberHash: 'hash',
      context: { tenant: 'org_1' },
    } as Partial<NovuOptions>;
    createNovu(options);
    const novu = createNovu(options);

    await novu.notifications.list();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('subscriber, subscriberHash are ignored');
    for (const body of backend.state.sessionBodies) {
      expect(body).not.toHaveProperty('subscriber');
      expect(body).not.toHaveProperty('subscriberHash');
      expect(body).not.toHaveProperty('context');
    }
  });

  it('warns once when a subscriber is opened without a hash or a token', () => {
    createFakeBackend();
    new Novu({ applicationIdentifier: 'app', subscriber: 'user_no_hash' });
    new Novu({ applicationIdentifier: 'app', subscriber: 'user_no_hash_2' });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('subscriberHash on your backend');
  });

  it('does not warn for a subscriber with a hash, keyless mode, or a token source alone', () => {
    createFakeBackend();
    new Novu({ applicationIdentifier: 'app', subscriber: 'user_1', subscriberHash: 'hash' });
    new Novu({});
    createNovu();

    expect(warn).not.toHaveBeenCalled();
  });
});

describe('asking the token source for a context', () => {
  it('accepts only context ids with a token source, and context data with a hash', () => {
    const ids: TokenNovuOptions = {
      applicationIdentifier: 'app',
      tokenEndpoint: TOKEN_ENDPOINT,
      context: { tenant: 'acme', app: { id: 'web' } },
    };
    const withData: TokenNovuOptions = {
      applicationIdentifier: 'app',
      tokenEndpoint: TOKEN_ENDPOINT,
      // @ts-expect-error the token route decides context data, so a token source takes ids only
      context: { tenant: { id: 'acme', data: { plan: 'pro' } } },
    };
    const hashWithData: StandardNovuOptions = {
      applicationIdentifier: 'app',
      subscriber: 'dana',
      context: { tenant: { id: 'acme', data: { plan: 'pro' } } },
    };

    expect([ids, withData, hashWithData]).toHaveLength(3);
  });

  it('rejects subscriber and hash props with a token source, and keeps them with a hash', () => {
    const rejected: TokenNovuOptions[] = [
      // @ts-expect-error the token decides who the user is
      { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT, subscriber: 'dana' },
      // @ts-expect-error the token decides who the user is
      { applicationIdentifier: 'app', getToken: async () => 'token', subscriberId: 'dana' },
      // @ts-expect-error the token replaces HMAC hashes
      { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT, subscriberHash: 'hash' },
      // @ts-expect-error the token replaces HMAC hashes
      { applicationIdentifier: 'app', tokenEndpoint: TOKEN_ENDPOINT, contextHash: 'hash' },
    ];
    const hashed: StandardNovuOptions = {
      applicationIdentifier: 'app',
      subscriber: 'dana',
      subscriberHash: 'hash',
      context: { tenant: 'acme' },
      contextHash: 'hash',
    };

    expect([...rejected, hashed]).toHaveLength(5);
  });

  it('asks the token endpoint for the context ids, without its data, and warns once that the data is dropped', async () => {
    const backend = createFakeBackend({ contextKeys: ['tenant:acme'] });
    const options = { context: { tenant: { id: 'acme', data: { plan: 'pro' } } } };
    createNovu(options);
    const novu = createNovu(options);

    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(new Set(backend.state.tokenRequests.map((request) => request.body))).toEqual(
      new Set(['{"context":{"tenant":"acme"}}'])
    );
    for (const body of backend.state.sessionBodies) {
      expect(body).not.toHaveProperty('context');
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('data is ignored');
  });

  it('skips null and empty context values', async () => {
    const backend = createFakeBackend({ contextKeys: ['app:web'] });
    // biome-ignore lint/suspicious/noExplicitAny: a JavaScript caller can pass null
    const context = { tenant: null, org: { id: '' }, app: { id: 'web', data: { plan: 'pro' } } } as any;

    const novu = createNovu({ context });
    const { error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests.map((request) => request.body)).toEqual(['{"context":{"app":"web"}}']);
  });

  it('passes the requested context ids to getToken, without warning when the token is for that context', async () => {
    const backend = createFakeBackend({ contextKeys: ['app:web', 'tenant:acme'] });
    const getToken = vi.fn(async () => backend.mintLoginToken());
    const novu = createNovu({ tokenEndpoint: undefined, getToken, context: { tenant: 'acme', app: 'web' } });

    await novu.notifications.list();

    expect(getToken.mock.calls).toEqual([[{ context: { tenant: 'acme', app: 'web' } }]]);
    expect(novu.contextKey).toBe('app:web,tenant:acme');
    expect(warn).not.toHaveBeenCalled();
  });

  it('uses a token scoped to another context than requested, and warns once', async () => {
    const backend = createFakeBackend({ contextKeys: ['tenant:other'] });
    const novu = createNovu({ context: { tenant: 'requested' } });

    const first = await novu.notifications.list();
    backend.advanceTime(10 * MINUTE_MS);
    const second = await novu.notifications.list();

    expect([first.error, second.error]).toEqual([undefined, undefined]);
    expect(backend.state.sessionBodies).toHaveLength(2);
    expect(novu.contextKey).toBe('tenant:other');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('tenant:other');
    expect(String(warn.mock.calls[0][0])).toContain('tenant:requested');
  });

  it('warns when the server-rendered initial token is scoped to another context than requested', async () => {
    const backend = createFakeBackend({ contextKeys: ['tenant:rendered'] });
    const novu = createNovu({ initialToken: backend.mintLoginToken(), context: { tenant: 'asked' } });

    await novu.notifications.list();

    expect(backend.state.tokenRequests).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('tenant:asked');
  });

  it('asks for a topic grant with the topic only', async () => {
    const backend = createFakeBackend();
    const novu = createNovu({ context: { tenant: 'org_1' } });

    const { error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests.map((request) => request.body)).toEqual([
      '{"context":{"tenant":"org_1"}}',
      '{"topicKey":"ticket:1"}',
    ]);
  });
});

describe('subscribing to a topic with a token source', () => {
  const subscriptionCalls = (backend: ReturnType<typeof createFakeBackend>) =>
    backend.state.apiCalls.filter((call) => call.path.includes('/topics/ticket:1/subscriptions'));

  it('asks the token endpoint for a grant for the topic and subscribes with it', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();

    const { data, error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });

    expect(error).toBeUndefined();
    expect(data?.topicKey).toBe('ticket:1');
    expect(backend.state.tokenRequests.map((request) => request.body)).toEqual(['{}', '{"topicKey":"ticket:1"}']);
    expect(backend.state.tokenRequests[1]).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(backend.state.subscribeBodies).toEqual([
      expect.objectContaining({ topicGrant: backend.state.topicGrants[0] }),
    ]);
  });

  it('calls getToken with no topic to sign in and with the topic to subscribe', async () => {
    const backend = createFakeBackend();
    const getToken = vi.fn(async ({ topicKey }: { topicKey?: string }) =>
      topicKey ? backend.mintTopicGrant(topicKey) : backend.mintLoginToken()
    );
    const novu = createNovu({ tokenEndpoint: undefined, getToken });

    const { error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });

    expect(error).toBeUndefined();
    expect(getToken.mock.calls).toEqual([[{}], [{ topicKey: 'ticket:1' }]]);
    expect(backend.state.subscribeBodies[0].topicGrant).toBe(backend.state.topicGrants[0]);
  });

  it('returns SubscriptionNotAllowedError without subscribing when the endpoint refuses the grant', async () => {
    const backend = createFakeBackend();
    backend.state.grantStatus = 403;
    const novu = createNovu();

    const { error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });
    const after = await novu.notifications.list();

    expect(error).toBeInstanceOf(SubscriptionNotAllowedError);
    expect((error as SubscriptionNotAllowedError).topicKey).toBe('ticket:1');
    expect(backend.state.subscribeBodies).toEqual([]);
    expect(after.error).toBeUndefined();
  });

  it.each(['topic_grant_invalid', 'topic_grant_expired', 'topic_grant_required'])(
    'returns SubscriptionNotAllowedError when Novu refuses the grant with %s',
    async (code) => {
      const backend = createFakeBackend();
      backend.state.subscribeError = code;
      const novu = createNovu();

      const { error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });

      expect(error).toBeInstanceOf(SubscriptionNotAllowedError);
      expect(backend.state.subscribeBodies).toHaveLength(1);
    }
  );

  it('does not subscribe in another context that a renewal signed in while the grant was fetched', async () => {
    const backend = createFakeBackend({ contextKeys: ['tenant:org_1'] });
    const novu = createNovu();
    await novu.notifications.list();
    backend.state.grantDelayMs = 100;

    const subscribing = novu.subscriptions.create({ topicKey: 'ticket:1' });
    await wait(10);
    backend.state.contextKeys = ['tenant:org_2'];
    backend.advanceTime(10 * MINUTE_MS);
    await novu.notifications.count({});
    expect(novu.contextKey).toBe('tenant:org_2');
    const { error } = await subscribing;

    expect(error?.originalError?.message).toMatch(/no longer current/);
    expect(backend.state.subscribeBodies).toEqual([]);
  });

  it('fails without subscribing when getToken answers a topic request with a login token', async () => {
    const backend = createFakeBackend();
    const getToken = vi.fn(async () => backend.mintLoginToken());
    const novu = createNovu({ tokenEndpoint: undefined, getToken });

    const { error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });

    expect(error).toBeInstanceOf(NovuError);
    expect(error).not.toBeInstanceOf(SubscriptionNotAllowedError);
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(backend.state.subscribeBodies).toEqual([]);
    expect(warn.mock.calls.some(([message]: unknown[]) => String(message).includes('tokens.create({ topic'))).toBe(
      true
    );
  });

  it('keeps a 403 that is not about the grant a generic error', async () => {
    const backend = createFakeBackend();
    backend.state.subscribeError = 'forbidden';
    const novu = createNovu();

    const { error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });

    expect(error).toBeInstanceOf(NovuError);
    expect(error).not.toBeInstanceOf(SubscriptionNotAllowedError);
  });

  it('tells subscription.create.resolved listeners the subscription was not allowed', async () => {
    const backend = createFakeBackend();
    backend.state.subscribeError = 'topic_grant_invalid';
    const novu = createNovu();
    const resolved: unknown[] = [];
    novu.on('subscription.create.resolved', ({ error }) => resolved.push(error));

    await novu.subscriptions.create({ topicKey: 'ticket:1' });

    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toBeInstanceOf(SubscriptionNotAllowedError);
  });

  it('does not ask for a grant to update or unsubscribe', async () => {
    const backend = createFakeBackend();
    const novu = createNovu();
    await novu.notifications.list();

    const updated = await novu.subscriptions.update({ topicKey: 'ticket:1', identifier: 'ticket-sub', name: 'x' });
    const deleted = await novu.subscriptions.delete({ topicKey: 'ticket:1', identifier: 'ticket-sub' });

    expect([updated.error, deleted.error]).toEqual([undefined, undefined]);
    expect(subscriptionCalls(backend)).toHaveLength(2);
    expect(backend.state.tokenRequests).toHaveLength(1);
  });

  it('subscribes without a grant for a subscriber signed in with a hash', async () => {
    const backend = createFakeBackend();
    const novu = new Novu({
      applicationIdentifier: 'app',
      subscriber: 'user_1',
      subscriberHash: 'hash',
      useCache: false,
    });

    const { error } = await novu.subscriptions.create({ topicKey: 'ticket:1' });

    expect(error).toBeUndefined();
    expect(backend.state.tokenRequests).toEqual([]);
    expect(backend.state.subscribeBodies).toHaveLength(1);
    expect(backend.state.subscribeBodies[0]).not.toHaveProperty('topicGrant');
  });
});

describe('signing out', () => {
  const ids = (data: { notifications: Array<{ id: string }> } | undefined) =>
    data?.notifications.map((notification) => notification.id);
  const openSocketTokens = () =>
    FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED).map(tokenOfUrl);

  it("tells listeners with SignedOutError on signOut, keeps calls from asking the token route, and shows only the next user's data after signIn", async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu({ useCache: true });
    await novu.notifications.list();
    expect(novu.subscriberId).toBe('alice');
    const errors: unknown[] = [];
    novu.on('session.initialize.resolved', ({ error }) => error && errors.push(error));

    await novu.signOut();
    expect(errors).toEqual([expect.any(SignedOutError)]);
    expect(novu.subscriberId).toBeUndefined();
    expect(novu.session).toBeUndefined();
    expect(novu.notifications.cache.getAll({ limit: 10 })).toBeUndefined();

    backend.state.signedInUser = 'bob';
    const whileSignedOut = await Promise.all([novu.notifications.list(), novu.notifications.count({})]);

    expect(whileSignedOut.map((result) => result.error?.originalError)).toEqual([
      expect.any(SignedOutError),
      expect.any(SignedOutError),
    ]);
    expect(backend.state.tokenRequests).toHaveLength(1);

    await novu.signIn();
    const results = await Promise.all([novu.notifications.list(), novu.notifications.count({})]);

    expect(results.map((result) => result.error)).toEqual([undefined, undefined]);
    expect(ids(results[0].data)).toEqual(['bob_notification']);
    expect(novu.subscriberId).toBe('bob');
    expect(backend.state.tokenRequests).toHaveLength(2);
    expect(backend.state.apiCalls.map((call) => call.subscriberId)).toEqual(['alice', 'bob', 'bob']);
  });

  it('drops a list response of the user before that arrives after signOut', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu({ useCache: true });
    await novu.notifications.list({ limit: 5 });
    novu.notifications.cache.clearAll();
    backend.state.apiBodyDelayMs = 100;
    const aliceList = novu.notifications.list();
    await wait(10);

    await novu.signOut();
    const { data, error } = await aliceList;

    expect(data).toBeUndefined();
    expect(error).toBeInstanceOf(NovuError);
    expect(novu.notifications.cache.getAll({ limit: 10 })).toBeUndefined();
  });

  it.each(transports)(
    'does not open the $transport socket with the old token when a sign-in after signOut failed with an outage',
    async (transport) => {
      const backend = createFakeBackend({ subscriberId: 'alice' });
      const novu = createNovu(transport.options);
      await novu.socket.connect();
      await wait();
      const aliceToken = backend.state.sessionTokens[0];
      await novu.signOut();
      await wait();
      backend.state.tokenEndpointStatus = 500;
      await novu.signIn();
      expect(novu.isSignedOut).toBe(false);
      fakeSocketIo.instances = [];
      const socketsBefore = FakeWebSocket.instances.length;

      const { error } = await novu.socket.connect();
      novu.on('notifications.unseen_count_changed', () => {});
      await wait();

      expect(FakeWebSocket.instances.slice(socketsBefore).map(tokenOfUrl)).not.toContain(aliceToken);
      expect(fakeSocketIo.instances.length > 0 ? fakeSocketIo.current?.openedWith : []).not.toContain(aliceToken);
      expect(FakeWebSocket.instances).toHaveLength(socketsBefore);
      expect(fakeSocketIo.instances).toHaveLength(0);
      expect(error).toBeInstanceOf(NovuError);
    }
  );

  it('stays signed out when signOut follows a signIn that waits for a renewal', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu();
    await novu.notifications.list();
    backend.state.sessionDelayMs = 100;
    backend.advanceTime(10 * MINUTE_MS);
    const renewing = novu.notifications.list();
    await wait(10);

    const signingIn = novu.signIn();
    await novu.signOut();
    backend.state.sessionDelayMs = 0;
    await Promise.all([renewing, signingIn]);
    await wait();

    expect(novu.isSignedOut).toBe(true);
    expect(novu.subscriberId).toBeUndefined();
  });

  it('signs in the user who logged in while an older sign-in was being refused', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    backend.state.signedInUser = null;
    backend.state.tokenDelayMs = 100;
    const novu = createNovu();
    await wait(10);

    backend.state.signedInUser = 'bob';
    await novu.signIn();

    expect(novu.subscriberId).toBe('bob');
  });

  it('answers a call made from a failed sign-in event after the cooldown, instead of leaving it pending', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    backend.state.tokenEndpointStatus = 500;
    const novu = createNovu();
    let fromListener: ReturnType<typeof novu.notifications.list> | undefined;
    novu.on('session.initialize.resolved', ({ error }) => {
      if (error && !fromListener) {
        fromListener = novu.notifications.list();
      }
    });

    await novu.notifications.list();
    const first = await Promise.race([fromListener, wait(200).then(() => 'still pending' as const)]);

    expect(first).not.toBe('still pending');
    backend.state.tokenEndpointStatus = 200;
    backend.advanceTime(11_000);
    const { error } = await novu.notifications.list();
    expect(error).toBeUndefined();
  });

  it('switches to the user the token route answers for on signIn while another is signed in', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu({ useCache: true });
    await novu.socket.connect();
    await novu.notifications.list();
    await wait();
    backend.state.signedInUser = 'bob';

    await novu.signIn();
    await wait();
    const { data } = await novu.notifications.list();

    expect(novu.subscriberId).toBe('bob');
    expect(ids(data)).toEqual(['bob_notification']);
    const sockets = FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED);
    expect(sockets.map((ws) => claimsOf(tokenOfUrl(ws)!).subscriberId)).toEqual(['bob']);

    await novu.socket.disconnect();
  });

  it('keeps the next user signed in, with their data and socket, at a renewal after signOut and signIn', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu({ useCache: true, socketUrl: 'https://ws.self-hosted.example.com' });
    novu.on('notifications.unseen_count_changed', () => {});
    await novu.notifications.list();
    await wait();
    await novu.signOut();
    backend.state.signedInUser = 'bob';
    await novu.signIn();
    await novu.notifications.list();
    await wait();
    const socketsBefore = fakeSocketIo.instances.length;

    backend.advanceTime(10 * MINUTE_MS);
    const { data, error } = await novu.notifications.count({});
    await wait();

    expect(error).toBeUndefined();
    expect(data).toBeDefined();
    expect(novu.subscriberId).toBe('bob');
    expect(ids(novu.notifications.cache.getAll({ limit: 10 }))).toEqual(['bob_notification']);
    expect(fakeSocketIo.instances).toHaveLength(socketsBefore);
  });

  it('stays signed out when a signIn after signOut answers after a second signOut', async () => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu({ useCache: true });
    await novu.socket.connect();
    await novu.notifications.list();
    await wait();
    await novu.signOut();
    backend.state.sessionDelayMs = 100;
    const signingIn = novu.signIn();
    await wait(10);

    await novu.signOut();
    await signingIn;
    await wait();

    expect(novu.isSignedOut).toBe(true);
    expect(novu.subscriberId).toBeUndefined();
    expect(novu.session).toBeUndefined();
    expect(novu.notifications.cache.getAll({ limit: 10 })).toBeUndefined();
    expect(openSocketTokens()).toEqual([]);

    backend.state.sessionDelayMs = 0;
    backend.state.signedInUser = 'bob';
    await novu.signIn();
    const { data } = await novu.notifications.list();

    expect(ids(data)).toEqual(['bob_notification']);
    expect(backend.state.apiCalls.map((call) => call.subscriberId)).toEqual(['alice', 'bob']);
  });
});

describe('when the token source says nobody is signed in', () => {
  const ids = (data: { notifications: Array<{ id: string }> } | undefined) =>
    data?.notifications.map((notification) => notification.id);
  const signedOutSources = [
    {
      source: 'the token route answers 401',
      signOut: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.state.signedInUser = null;
      },
      sourceOptions: (_backend: ReturnType<typeof createFakeBackend>) => ({}),
    },
    {
      source: 'the token route answers 403',
      signOut: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.state.tokenEndpointStatus = 403;
      },
      sourceOptions: (_backend: ReturnType<typeof createFakeBackend>) => ({}),
    },
    {
      source: 'getToken returns null',
      signOut: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.state.signedInUser = null;
      },
      sourceOptions: (backend: ReturnType<typeof createFakeBackend>) => ({
        tokenEndpoint: undefined,
        getToken: async () => (backend.state.signedInUser === null ? null : backend.mintLoginToken()),
      }),
    },
  ];

  it.each(signedOutSources.flatMap((source) => transports.map((transport) => ({ ...source, ...transport }))))(
    'closes the $transport socket and stops calling the token source when $source at a renewal',
    async ({ signOut, sourceOptions, ...transport }) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
      try {
        fakeSocketIo.instances = [];
        const backend = createFakeBackend({ subscriberId: 'alice' });
        const elapse = async (ms: number) => {
          backend.advanceTime(ms);
          await vi.advanceTimersByTimeAsync(ms);
        };
        const tokenSourceCalls = vi.fn();
        const source = sourceOptions(backend) as { getToken?: (request: object) => Promise<string | null> };
        const getToken = source.getToken;
        const novu = createNovu({
          ...transport.options,
          ...source,
          ...(getToken && {
            getToken: (request: object) => {
              tokenSourceCalls();

              return getToken(request);
            },
          }),
        } as Partial<NovuOptions>);
        novu.on('notifications.unseen_count_changed', () => {});
        await elapse(100);
        expect(novu.subscriberId).toBe('alice');
        const calls = () => backend.state.tokenRequests.length + tokenSourceCalls.mock.calls.length;
        expect(calls()).toBe(1);

        const elapseInSteps = async (ms: number) => {
          for (let elapsed = 0; elapsed < ms; elapsed += 5000) {
            await elapse(5000);
          }
        };

        signOut(backend);
        await elapseInSteps(10 * MINUTE_MS);
        const afterRefusal = calls();
        await elapseInSteps(10 * MINUTE_MS);

        expect(afterRefusal).toBeGreaterThanOrEqual(2);
        expect(calls()).toBe(afterRefusal);
        expect(novu.subscriberId).toBeUndefined();
        expect(FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED)).toEqual([]);
        expect(!(fakeSocketIo.current?.connected ?? false)).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each([
    {
      outage: 'the token route answers 500',
      fail: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.state.tokenEndpointStatus = 500;
      },
    },
    {
      outage: 'the token route cannot be reached',
      fail: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.state.tokenEndpointDown = true;
      },
    },
    {
      outage: 'getToken throws',
      fail: (backend: ReturnType<typeof createFakeBackend>) => {
        backend.state.tokenEndpointDown = true;
      },
      options: (backend: ReturnType<typeof createFakeBackend>) => ({
        tokenEndpoint: undefined,
        getToken: async () => {
          if (backend.state.tokenEndpointDown) {
            throw new Error('token service is down');
          }

          return backend.mintLoginToken();
        },
      }),
    },
  ])('keeps the user and their data when $outage at a renewal', async ({ fail, options }) => {
    const backend = createFakeBackend({ subscriberId: 'alice' });
    const novu = createNovu({ useCache: true, ...options?.(backend) });
    await novu.notifications.list();
    fail(backend);
    backend.advanceTime(10 * MINUTE_MS);

    const { error } = await novu.notifications.count({});

    expect(error).toBeInstanceOf(NovuError);
    expect(error?.originalError).not.toBeInstanceOf(SignedOutError);
    expect(novu.subscriberId).toBe('alice');
    expect(ids(novu.notifications.cache.getAll({ limit: 10 }))).toEqual(['alice_notification']);
  });
});

describe('switching the context with changeContext', () => {
  const ACME = '{"context":{"tenant":"acme"}}';
  const GLOBEX = '{"context":{"tenant":"globex"}}';
  const INITECH = '{"context":{"tenant":"initech"}}';
  const ids = (data: { notifications: Array<{ id: string }> } | undefined) =>
    data?.notifications.map((notification) => notification.id);
  const routeBodies = (backend: ReturnType<typeof createFakeBackend>) =>
    backend.state.tokenRequests.map((request) => request.body);
  const openSocketTokens = () =>
    FakeWebSocket.instances.filter((ws) => ws.readyState !== FakeWebSocket.CLOSED).map(tokenOfUrl);

  /** Dana, whose token route mints for the context it is asked for, signed in to acme with its list cached. */
  const signInToAcme = async (options: Partial<NovuOptions> = {}) => {
    const backend = createFakeBackend({ subscriberId: 'dana' });
    backend.state.contextFromRequest = true;
    const novu = createNovu({ useCache: true, context: { tenant: 'acme' }, ...options } as Partial<NovuOptions>);
    const { data } = await novu.notifications.list();
    expect(ids(data)).toEqual(['dana@tenant:acme_notification']);

    return { backend, novu };
  };

  it.each(transports)(
    "signs in to the new context with a new token, session and $transport socket, and drops the old context's data before listeners hear of it",
    async (transport) => {
      const { backend, novu } = await signInToAcme(transport.options);
      await novu.socket.connect();
      await wait();
      const cachedOnResolve: unknown[] = [];
      novu.on('session.initialize.resolved', ({ data }) => {
        if (data) {
          cachedOnResolve.push(novu.notifications.cache.getAll({ limit: 10 }));
        }
      });

      await novu.changeContext({ context: { tenant: 'globex' } });
      await wait();
      const { data } = await novu.notifications.list();

      expect(routeBodies(backend)).toEqual([ACME, GLOBEX]);
      expect(novu.contextKey).toBe('tenant:globex');
      expect(cachedOnResolve).toEqual([undefined]);
      expect(ids(data)).toEqual(['dana@tenant:globex_notification']);
      expect(transport.openConnections()).toBe(1);
      expect(claimsOf(transport.liveToken() ?? '').contextKeys).toEqual(['tenant:globex']);

      await novu.socket.disconnect();
    }
  );

  it.each(transports)(
    'opens one $transport socket, with the new context token, when it was asked for before the first sign-in ended',
    async (transport) => {
      const backend = createFakeBackend({ subscriberId: 'dana' });
      backend.state.contextFromRequest = true;
      const novu = createNovu({ ...transport.options, context: { tenant: 'acme' } } as Partial<NovuOptions>);

      const connecting = novu.socket.connect();
      const switching = novu.changeContext({ context: { tenant: 'globex' } });
      await Promise.all([connecting, switching]);
      await wait();

      expect(transport.openConnections()).toBe(1);
      expect(claimsOf(transport.liveToken() ?? '').contextKeys).toEqual(['tenant:globex']);

      await novu.socket.disconnect();
    }
  );

  it("signs out, keeping none of the old context's data and no socket, when the token route refuses the new context", async () => {
    const { backend, novu } = await signInToAcme();
    await novu.socket.connect();
    await wait();
    backend.state.refusedTenants.add('initech');

    await novu.changeContext({ context: { tenant: 'initech' } });
    await wait();
    const { data, error } = await novu.notifications.list();

    expect(novu.isSignedOut).toBe(true);
    expect(novu.subscriberId).toBeUndefined();
    expect(novu.notifications.cache.getAll({ limit: 10 })).toBeUndefined();
    expect(openSocketTokens()).toEqual([]);
    expect(data).toBeUndefined();
    expect(error?.originalError).toBeInstanceOf(SignedOutError);
    expect(routeBodies(backend)).toEqual([ACME, INITECH]);
  });

  it("drops the old context's data at the switch when the new token cannot be fetched, and signs in to the new context on the first call after the cooldown", async () => {
    const { backend, novu } = await signInToAcme();
    backend.state.tokenEndpointStatus = 500;

    const switching = novu.changeContext({ context: { tenant: 'globex' } });
    expect(novu.subscriberId).toBeUndefined();
    expect(novu.notifications.cache.getAll({ limit: 10 })).toBeUndefined();
    await switching;

    expect(novu.subscriberId).toBeUndefined();
    expect(novu.sessionState.kind).toBe('unavailable');
    const insideCooldown = await novu.notifications.list();
    expect(insideCooldown.error).toBeInstanceOf(NovuError);
    expect(routeBodies(backend)).toEqual([ACME, GLOBEX]);

    backend.state.tokenEndpointStatus = 200;
    backend.advanceTime(RENEWAL_COOLDOWN_MS);
    const { data, error } = await novu.notifications.list();

    expect(error).toBeUndefined();
    expect(ids(data)).toEqual(['dana@tenant:globex_notification']);
    expect(routeBodies(backend)).toEqual([ACME, GLOBEX, GLOBEX]);
  });

  it('does not cache a list of the old context that answers after the switch', async () => {
    const { backend, novu } = await signInToAcme();
    novu.notifications.cache.clearAll();
    backend.state.apiBodyDelayMs = 100;
    const acmeList = novu.notifications.list();
    await wait(10);
    backend.state.apiBodyDelayMs = 0;

    await novu.changeContext({ context: { tenant: 'globex' } });
    const { data: acmeData, error } = await acmeList;

    expect(acmeData).toBeUndefined();
    expect(error).toBeInstanceOf(NovuError);
    expect(novu.notifications.cache.getAll({ limit: 10 })).toBeUndefined();
    const { data } = await novu.notifications.list();
    expect(ids(data)).toEqual(['dana@tenant:globex_notification']);
  });

  it('asks only for the last context when switched twice while a renewal of the old one runs', async () => {
    const { backend, novu } = await signInToAcme();
    backend.state.tokenDelayMs = 50;
    backend.advanceTime(10 * MINUTE_MS);
    const renewing = novu.notifications.count({});
    await wait(10);
    expect(routeBodies(backend)).toEqual([ACME, ACME]);

    const toGlobex = novu.changeContext({ context: { tenant: 'globex' } });
    const toInitech = novu.changeContext({ context: { tenant: 'initech' } });
    await Promise.all([renewing, toGlobex, toInitech]);
    backend.state.tokenDelayMs = 0;
    const { data } = await novu.notifications.list();

    expect(novu.contextKey).toBe('tenant:initech');
    expect(ids(data)).toEqual(['dana@tenant:initech_notification']);
    expect(routeBodies(backend)).toEqual([ACME, ACME, INITECH]);
  });

  it('ends in the last context when switched again while the sign-in of the switch before runs', async () => {
    const { backend, novu } = await signInToAcme();
    backend.state.tokenDelayMs = 50;

    const toGlobex = novu.changeContext({ context: { tenant: 'globex' } });
    await wait(10);
    const toInitech = novu.changeContext({ context: { tenant: 'initech' } });
    await Promise.all([toGlobex, toInitech]);
    backend.state.tokenDelayMs = 0;
    const { data } = await novu.notifications.list();

    expect(novu.contextKey).toBe('tenant:initech');
    expect(ids(data)).toEqual(['dana@tenant:initech_notification']);
    expect(routeBodies(backend)).toEqual([ACME, GLOBEX, INITECH]);
  });

  it('does not ask the token route again when switched to the context it is in', async () => {
    const { backend, novu } = await signInToAcme();

    await novu.changeContext({ context: { tenant: { id: 'acme' } } });

    expect(routeBodies(backend)).toEqual([ACME]);
    expect(ids(novu.notifications.cache.getAll({ limit: 10 }))).toEqual(['dana@tenant:acme_notification']);
  });

  it('takes context ids only, and sends only the ids of context data passed from plain JS with one warning', async () => {
    vi.resetModules();
    const { Novu: FreshNovu } = await import('../novu');
    const backend = createFakeBackend({ subscriberId: 'dana' });
    backend.state.contextFromRequest = true;
    const novu = new FreshNovu({
      applicationIdentifier: 'app',
      tokenEndpoint: TOKEN_ENDPOINT,
      context: { tenant: 'acme' },
    });
    await novu.notifications.list();

    // @ts-expect-error the token route decides context data, so a token source takes ids only
    await novu.changeContext({ context: { tenant: { id: 'globex', data: { plan: 'pro' } } } });
    // @ts-expect-error the token decides the subscriber and replaces HMAC hashes
    await novu.changeContext({ context: { tenant: { id: 'initech', data: { plan: 'pro' } } }, contextHash: 'hash' });

    expect(routeBodies(backend)).toEqual([ACME, GLOBEX, INITECH]);
    expect(warn.mock.calls.map(([message]: unknown[]) => message)).toEqual([
      '[Novu] context data is ignored with a token source: only the ids are sent, and your token route signs the data.',
      expect.stringContaining('contextHash is ignored'),
    ]);
  });

  it('refuses to change the subscriber with a token source, pointing to signIn()', async () => {
    createFakeBackend();
    const novu = createNovu();

    const changing = novu.changeSubscriber({ subscriber: { subscriberId: 'other' } });

    await expect(changing).rejects.toBeInstanceOf(NovuError);
    await expect(changing).rejects.toThrow(/signIn\(\)/);
  });
});
