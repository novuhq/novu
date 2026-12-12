import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Novu } from '../novu';
import { SubscriberTokenRequiredError } from '../utils/errors';

const REFUSAL = {
  statusCode: 403,
  error: 'subscriber_token_required',
  message: 'This environment requires signed subscriber tokens, and this session has none. See https://docs.novu.co/x',
};

const refuseEverySession = (extra: Record<string, unknown> = {}) => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes('/inbox/session')) {
      return { ok: false, status: 403, json: async () => ({ ...REFUSAL, ...extra }) } as unknown as Response;
    }

    return { ok: true, status: 200, json: async () => ({ data: [] }) } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
};

const createNovu = (subscriberId: string) => new Novu({ applicationIdentifier: 'app', subscriberId, useCache: false });

let consoleError: { mock: { calls: unknown[][] } };

beforeEach(() => {
  vi.stubGlobal('WebSocket', class {});
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a session refused because the environment requires signed subscriber tokens', () => {
  it("prints the server's reason once, however many subscribers are refused", async () => {
    refuseEverySession();

    await createNovu('refused_1').notifications.list();
    await createNovu('refused_1').notifications.list();
    await createNovu('refused_2').notifications.list();

    const printed = consoleError.mock.calls.map(([message]: unknown[]) => String(message));
    expect(printed).toEqual([`[Novu] Inbox session refused. ${REFUSAL.message}`]);
  });

  it.each([
    ['Development', { isDevelopmentMode: true }, true],
    ['Production', { isDevelopmentMode: false }, false],
    ['an API that does not say', {}, false],
  ])('fails calls with a SubscriberTokenRequiredError for %s', async (_, extra, isDevelopmentMode) => {
    refuseEverySession(extra);

    const { error } = await createNovu('refused_typed').notifications.list();

    expect(error).toBeInstanceOf(SubscriberTokenRequiredError);
    expect((error as SubscriberTokenRequiredError).isDevelopmentMode).toBe(isDevelopmentMode);
  });

  it.each([
    ['notifications.list', (novu: Novu) => novu.notifications.list()],
    ['notifications.count', (novu: Novu) => novu.notifications.count()],
    ['preferences.list', (novu: Novu) => novu.preferences.list()],
  ] as const)('%s refused on a live hash session fails with a SubscriberTokenRequiredError', async (_, call) => {
    const toBase64Url = (value: object) =>
      btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const sessionJwt = `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ subscriberId: 'live', exp: Math.floor(Date.now() / 1000) + 600 })}.sig`;
    const refuseCalls = vi.fn(async (url: string) =>
      url.includes('/inbox/session')
        ? new Response(
            JSON.stringify({
              data: {
                token: sessionJwt,
                unreadCount: { total: 0, severity: {} },
                isDevelopmentMode: true,
                removeNovuBranding: false,
                maxSnoozeDurationHours: 24,
              },
            }),
            { status: 200 }
          )
        : new Response(JSON.stringify({ ...REFUSAL, statusCode: 401 }), { status: 401 })
    );
    vi.stubGlobal('fetch', refuseCalls);
    const novu = createNovu('live');
    await vi.waitFor(() => expect(novu.session).toBeDefined());

    const { error } = await call(novu);

    expect(refuseCalls.mock.calls.filter(([url]) => !String(url).includes('/inbox/session')).length).toBeGreaterThan(0);
    expect(error).toBeInstanceOf(SubscriberTokenRequiredError);
    expect((error as SubscriberTokenRequiredError).isDevelopmentMode).toBe(true);
  });

  it('prints nothing for another refusal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          ({
            ok: false,
            status: 400,
            json: async () => ({ statusCode: 400, message: 'Please provide a valid HMAC hash' }),
          }) as unknown as Response
      )
    );

    await createNovu('bad_hash').notifications.list();

    expect(consoleError).not.toHaveBeenCalled();
  });
});
