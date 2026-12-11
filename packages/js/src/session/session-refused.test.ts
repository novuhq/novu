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
