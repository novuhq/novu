import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { agent } from './agent.resource';
import {
  createPlatformApi,
  dispatchPlatformEvent,
  PlatformApiError,
  parsePlatformEventBridgeRequest,
} from './platform-event';
import type {
  AgentPlatformEventBridgeRequest,
  PlatformEventContext,
  SlackLinkSharedPayload,
} from './platform-event.types';

const bridge: AgentPlatformEventBridgeRequest = {
  version: 1,
  timestamp: '2026-12-03T00:00:00.000Z',
  deliveryId: 'd1',
  event: 'onPlatformEvent',
  agentId: 'support',
  integrationIdentifier: 'slack-prod',
  platform: 'slack',
  apiUrl: 'https://api.novu.test/',
  platformEvent: {
    id: 'Ev1',
    type: 'link_shared',
    payload: {
      type: 'link_shared',
      channel: 'C1',
      message_ts: '1.2',
      links: [{ domain: 'a.com', url: 'https://a.com/1' }],
    },
    workspaceId: 'T1',
    subscriberId: 'sub-1',
    integrationIdentifier: 'slack-prod',
    receivedAt: '2026-12-03T00:00:00.000Z',
  },
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('onPlatformEvent', () => {
  it('calls the handler with the platform first and a narrowed event', async () => {
    const seen: unknown[] = [];
    const support = agent('support', {
      onMessage: () => undefined,
      onPlatformEvent: async (platform, event, ctx) => {
        if (platform === 'slack' && event.is('link_shared')) {
          expectTypeOf(event.payload).toEqualTypeOf<SlackLinkSharedPayload>();
          seen.push(platform, event.payload.links[0].url, event.workspaceId, ctx.integrationIdentifier);
        }
      },
    });

    await dispatchPlatformEvent({ agent: support, bridge, secretKey: 'sk', fetch: vi.fn() });

    expect(seen).toEqual(['slack', 'https://a.com/1', 'T1', 'slack-prod']);
  });

  it('is a no-op without a handler and logs handler failures', async () => {
    const logger = { error: vi.fn() };
    await dispatchPlatformEvent({
      agent: agent('support', { onMessage: () => undefined }),
      bridge,
      secretKey: 'sk',
      logger,
    });
    expect(logger.error).not.toHaveBeenCalled();

    const failing = agent('support', {
      onMessage: () => undefined,
      onPlatformEvent: () => {
        throw new Error('boom');
      },
    });
    await dispatchPlatformEvent({ agent: failing, bridge, secretKey: 'sk', logger });
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('binds ctx.platformApi to the event integration and workspace', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { status: 200, headers: {}, body: { ok: true } } }));
    const support = agent('support', {
      onMessage: () => undefined,
      onPlatformEvent: async (_platform, _event, ctx) => {
        expect(await ctx.platformApi.call('chat.unfurl', { channel: 'C1' })).toEqual({ ok: true });
      },
    });

    await dispatchPlatformEvent({
      agent: support,
      bridge,
      secretKey: 'sk',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.novu.test/v1/agents/support/integrations/slack-prod/platform-api');
    expect((init.headers as Record<string, string>).Authorization).toBe('ApiKey sk');
    expect(JSON.parse(init.body as string)).toEqual({
      method: 'POST',
      path: '/chat.unfurl',
      body: { channel: 'C1' },
      workspaceId: 'T1',
    });
  });

  it('sends the webhook transaction id on every ctx.platformApi call', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { status: 200, headers: {}, body: { ok: true } } }));
    const support = agent('support', {
      onMessage: () => undefined,
      onPlatformEvent: async (_platform, _event, ctx) => {
        await ctx.platformApi.call('chat.unfurl', { channel: 'C1' });
        await ctx.platformApi.request({ method: 'GET', path: '/conversations.info', query: { channel: 'C1' } });
      },
    });

    await dispatchPlatformEvent({
      agent: support,
      bridge: { ...bridge, transactionId: 'Ev0CQGBE6KN3' },
      secretKey: 'sk',
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect((init.headers as Record<string, string>)['novu-transaction-id']).toBe('Ev0CQGBE6KN3');
    }
  });

  it('reads the transaction id from the bridge request', () => {
    expect(parsePlatformEventBridgeRequest({ ...bridge, transactionId: 'Ev9' })?.transactionId).toBe('Ev9');
    expect(parsePlatformEventBridgeRequest(bridge)).not.toHaveProperty('transactionId');
  });

  it('sends no transaction id when the bridge request has none', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { status: 200, headers: {}, body: { ok: true } } }));
    const support = agent('support', {
      onMessage: () => undefined,
      onPlatformEvent: async (_platform, _event, ctx) => {
        await ctx.platformApi.call('chat.unfurl');
      },
    });

    await dispatchPlatformEvent({
      agent: support,
      bridge,
      secretKey: 'sk',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers as Record<string, string>).not.toHaveProperty('novu-transaction-id');
  });

  it('passes the resolved subscriber on the event, and null when none is linked', async () => {
    const seen: Array<string | null> = [];
    const support = agent('support', {
      onMessage: () => undefined,
      // ctx is optional to declare
      onPlatformEvent: async (_platform, event) => {
        seen.push(event.subscriberId);
      },
    });

    await dispatchPlatformEvent({ agent: support, bridge, secretKey: 'sk' });
    const unlinked = parsePlatformEventBridgeRequest({
      ...bridge,
      platformEvent: { ...bridge.platformEvent, subscriberId: undefined },
    });
    expect(unlinked).not.toBeNull();
    await dispatchPlatformEvent({
      agent: support,
      bridge: unlinked as AgentPlatformEventBridgeRequest,
      secretKey: 'sk',
    });

    expect(seen).toEqual(['sub-1', null]);
  });
});

describe('onPlatformEvent types', () => {
  it('narrows with or without ctx, and ctx is never undefined when declared', () => {
    agent('typed', {
      onMessage: () => undefined,
      onPlatformEvent: (platform, event) => {
        if (platform === 'slack' && event.is('link_shared')) {
          expectTypeOf(event.payload).toEqualTypeOf<SlackLinkSharedPayload>();
        }
        expectTypeOf(event.subscriberId).toEqualTypeOf<string | null>();
      },
    });
    agent('typed-ctx', {
      onMessage: () => undefined,
      onPlatformEvent: async (platform, event, ctx) => {
        if (platform === 'slack' && event.is('link_shared')) {
          expectTypeOf(event.payload).toEqualTypeOf<SlackLinkSharedPayload>();
        }
        expectTypeOf(ctx).toEqualTypeOf<PlatformEventContext>();
      },
    });
  });
});

describe('createPlatformApi', () => {
  it('throws when Novu refuses the call, and returns platform errors as data', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'Slack method "auth.revoke" cannot be called' }, 403))
      .mockResolvedValueOnce(jsonResponse({ data: { status: 200, headers: {}, body: { ok: false, error: 'x' } } }));
    const api = createPlatformApi({
      apiUrl: 'https://api.novu.test',
      secretKey: 'sk',
      agentId: 'support',
      integrationIdentifier: 'slack-prod',
      fetch: fetchMock,
    });

    await expect(api.call('auth.revoke')).rejects.toBeInstanceOf(PlatformApiError);
    expect(await api.call('chat.unfurl')).toEqual({ ok: false, error: 'x' });
  });

  it('stays unlinked when used on its own', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: { status: 200, headers: {}, body: { ok: true } } }));
    const api = createPlatformApi({
      apiUrl: 'https://api.novu.test',
      secretKey: 'sk',
      agentId: 'support',
      integrationIdentifier: 'slack-prod',
      fetch: fetchMock as unknown as typeof fetch,
    });

    await api.call('chat.unfurl');

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers as Record<string, string>).not.toHaveProperty('novu-transaction-id');
  });
});
