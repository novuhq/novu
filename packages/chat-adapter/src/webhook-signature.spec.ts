import { createHmac } from 'node:crypto';
import { createMemoryState } from '@chat-adapter/state-memory';
import { signNovuRequest } from '@novu/bridge-signature';
import { Chat } from 'chat';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNovuAdapter, verifyNovuRequest, verifyNovuSignature } from './index.js';
import type { AgentBridgeRequest, NovuAdapterConfig } from './types.js';

const KEY = 'bridge-secret';
const OLD_KEY = 'previous-bridge-secret';
const BRIDGE_URL = 'https://bridge.example.com/api/novu';
const AGENT_EVENT_PARAMS = ['action', 'agentId', 'event'];
const MINUTE = 60_000;

function bridgeRequest(event = 'onMessage', agentId = 'support-agent'): AgentBridgeRequest {
  const now = new Date().toISOString();

  return {
    version: 1,
    timestamp: now,
    deliveryId: `d-${Math.random()}`,
    event,
    agentId,
    replyUrl: 'https://api.novu.co/reply',
    conversationId: 'conv-1',
    integrationIdentifier: 'slack-prod',
    action: null,
    message: {
      text: 'hello',
      platformMessageId: 'pm-1',
      author: { userId: 'u1', userName: 'alice', fullName: 'Alice', isBot: false },
      timestamp: now,
    },
    reaction: null,
    conversation: {
      identifier: 'conv-1',
      status: 'open',
      metadata: {},
      messageCount: 2,
      createdAt: now,
      lastActivityAt: now,
    },
    subscriber: { subscriberId: 'sub-1' },
    history: [],
    platform: 'slack',
    platformContext: { threadId: 'pm-1', channelId: 'C1', isDM: false },
  } as AgentBridgeRequest;
}

/** The URL Novu's bridge executor posts an agent event to. */
function agentEventUrl(agentId = 'support-agent', event = 'onMessage'): URL {
  const url = new URL(BRIDGE_URL);
  url.searchParams.set('action', 'agent-event');
  url.searchParams.set('agentId', agentId);
  url.searchParams.set('event', event);

  return url;
}

function novuSign(body: string, options: { keys?: string[]; now?: number; url?: URL } = {}): Promise<string> {
  return signNovuRequest({
    secretKeys: options.keys ?? [KEY],
    request: { method: 'POST', url: options.url ?? agentEventUrl(), signedParams: AGENT_EVENT_PARAMS, body },
    now: options.now,
  });
}

/** The header an older Novu sent: `t` and one hex `v1` over `t.body`, nothing else. */
function legacyV1Header(body: string, now = Date.now()): string {
  return `t=${now},v1=${createHmac('sha256', KEY).update(`${now}.${body}`).digest('hex')}`;
}

async function buildAdapter(config: Partial<NovuAdapterConfig> = {}) {
  const adapter = createNovuAdapter({
    apiKey: 'api-key',
    agentIdentifier: 'support-agent',
    bridgeSecret: KEY,
    fetch: (async () => new Response(null, { status: 200 })) as typeof fetch,
    ...config,
  });
  const chat = new Chat({ userName: 'support', adapters: { novu: adapter }, state: createMemoryState() });
  const handled = vi.fn();
  chat.onSubscribedMessage(handled);
  await chat.initialize();

  return { adapter, handled };
}

type Delivery = { header?: string; body: string; url?: URL; method?: string };

async function send(config: Partial<NovuAdapterConfig>, request: Delivery) {
  const { adapter, handled } = await buildAdapter(config);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (request.header !== undefined) {
    headers['novu-signature'] = request.header;
  }
  const response = await adapter.handleWebhook(
    new Request(request.url ?? agentEventUrl(), { method: request.method ?? 'POST', headers, body: request.body })
  );

  return { response, dispatched: handled.mock.calls.length > 0 };
}

async function deliver(
  config: Partial<NovuAdapterConfig>,
  request: Delivery
): Promise<{ status: number; dispatched: boolean }> {
  const { response, dispatched } = await send(config, request);

  return { status: response.status, dispatched };
}

async function refusalReason(config: Partial<NovuAdapterConfig>, request: Delivery): Promise<unknown> {
  const { response } = await send(config, request);
  expect(response.status).toBe(401);

  return ((await response.json()) as { error?: unknown }).error;
}

const ACCEPTED = { status: 200, dispatched: true };
const REFUSED = { status: 401, dispatched: false };

describe('chat adapter bridge signature', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('accepts an agent event signed the way Novu signs it', async () => {
    const body = JSON.stringify(bridgeRequest());

    expect(await deliver({}, { header: await novuSign(body), body })).toEqual(ACCEPTED);
  });

  it('refuses the header replayed to another agentId', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body);

    expect(await deliver({}, { header, body, url: agentEventUrl('other-agent') })).toEqual(REFUSED);
  });

  it("refuses an unchanged request delivered to another agent's adapter", async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body);

    expect(await deliver({ agentIdentifier: 'other-agent' }, { header, body })).toEqual(REFUSED);
  });

  it("refuses a v1 request whose body names another agent, delivered to this agent's adapter", async () => {
    const body = JSON.stringify(bridgeRequest('onMessage', 'other-agent'));

    expect(await deliver({}, { header: legacyV1Header(body), body })).toEqual(REFUSED);
  });

  it('refuses the header replayed as another event', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body);

    expect(await deliver({}, { header, body, url: agentEventUrl('support-agent', 'onResolve') })).toEqual(REFUSED);
  });

  it('refuses a changed body', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body);

    expect(await deliver({}, { header, body: JSON.stringify(bridgeRequest()) })).toEqual(REFUSED);
  });

  it('refuses the same JSON sent with different bytes', async () => {
    const payload = bridgeRequest();
    const header = await novuSign(JSON.stringify(payload));

    expect(await deliver({}, { header, body: JSON.stringify(payload, null, 2) })).toEqual(REFUSED);
  });

  it('refuses the header replayed with another method', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body);

    expect(await deliver({}, { header, body, method: 'PUT' })).toEqual(REFUSED);
  });

  it('accepts a v1-only header from an older Novu', async () => {
    const body = JSON.stringify(bridgeRequest());

    expect(await deliver({}, { header: legacyV1Header(body), body })).toEqual(ACCEPTED);
  });

  it('refuses a v1-only header with requireSignatureV2', async () => {
    const body = JSON.stringify(bridgeRequest());

    expect(await deliver({ requireSignatureV2: true }, { header: legacyV1Header(body), body })).toEqual(REFUSED);
  });

  it('refuses a v1-only header when NOVU_REQUIRE_SIGNATURE_V2=true', async () => {
    vi.stubEnv('NOVU_REQUIRE_SIGNATURE_V2', 'true');
    const body = JSON.stringify(bridgeRequest());

    expect(await deliver({}, { header: legacyV1Header(body), body })).toEqual(REFUSED);
  });

  it('accepts a v2 header with requireSignatureV2', async () => {
    const body = JSON.stringify(bridgeRequest());

    expect(await deliver({ requireSignatureV2: true }, { header: await novuSign(body), body })).toEqual(ACCEPTED);
  });

  it('refuses a header 5 min 1 s old', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body, { now: Date.now() - 5 * MINUTE - 1000 });

    expect(await deliver({}, { header, body })).toEqual(REFUSED);
  });

  it('refuses a header 5 min 1 s in the future', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body, { now: Date.now() + 5 * MINUTE + 1000 });

    expect(await deliver({}, { header, body })).toEqual(REFUSED);
  });

  it('accepts a header 4 min 50 s old', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body, { now: Date.now() - 4 * MINUTE - 50_000 });

    expect(await deliver({}, { header, body })).toEqual(ACCEPTED);
  });

  it('accepts a header 1 min in the future (clock skew inside the window)', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body, { now: Date.now() + MINUTE });

    expect(await deliver({}, { header, body })).toEqual(ACCEPTED);
  });

  it('applies maxSignatureAgeMs as the tolerance', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body, { now: Date.now() - 2 * MINUTE });

    expect(await deliver({ maxSignatureAgeMs: MINUTE }, { header, body })).toEqual(REFUSED);
  });

  it('applies signatureToleranceMs as the tolerance', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body, { now: Date.now() - 2 * MINUTE });

    expect(await deliver({ signatureToleranceMs: MINUTE }, { header, body })).toEqual(REFUSED);
    expect(await deliver({ signatureToleranceMs: 3 * MINUTE }, { header, body })).toEqual(ACCEPTED);
  });

  it('says why it refused in the 401 body', async () => {
    const body = JSON.stringify(bridgeRequest());

    expect(await refusalReason({}, { body })).toBe('missing');
    expect(await refusalReason({}, { header: legacyV1Header(body, Date.now() - 6 * MINUTE), body })).toBe('expired');
    expect(await refusalReason({ requireSignatureV2: true }, { header: legacyV1Header(body), body })).toBe(
      'v2-required'
    );
    expect(await refusalReason({ agentIdentifier: 'other-agent' }, { header: await novuSign(body), body })).toBe(
      'agent-mismatch'
    );
  });

  it('accepts a header signed during a key rotation, in either key order', async () => {
    const body = JSON.stringify(bridgeRequest());

    expect(await deliver({}, { header: await novuSign(body, { keys: [OLD_KEY, KEY] }), body })).toEqual(ACCEPTED);
    expect(await deliver({}, { header: await novuSign(body, { keys: [KEY, OLD_KEY] }), body })).toEqual(ACCEPTED);
  });

  it('refuses a wrong v2 even when the v1 next to it is right', async () => {
    const body = JSON.stringify(bridgeRequest());
    const now = Date.now();
    const v2FromOtherKey = (await novuSign(body, { keys: ['another-key'], now }))
      .split(',')
      .find((f) => f.startsWith('v2='));
    const header = `${legacyV1Header(body, now)},${v2FromOtherKey},q=action.agentId.event`;

    expect(await deliver({}, { header, body })).toEqual(REFUSED);
  });
});

describe('verifyNovuRequest', () => {
  it('verifies the method, signed query and raw body', async () => {
    const body = JSON.stringify(bridgeRequest());
    const header = await novuSign(body);
    const verify = (method: string) =>
      verifyNovuRequest({ header, secretKeys: [KEY], request: { method, url: agentEventUrl(), body } });

    expect(await verify('POST')).toEqual({ ok: true, version: 'v2' });
    expect(await verify('PUT')).toEqual({ ok: false, reason: 'mismatch' });
  });
});

describe('deprecated verifyNovuSignature(header, rawBody, secret)', () => {
  const body = JSON.stringify(bridgeRequest());

  it('accepts the v1 inside the header current Novu sends', async () => {
    expect(verifyNovuSignature(await novuSign(body), body, KEY)).toBe(true);
  });

  it('accepts a v1-only header from an older Novu', () => {
    expect(verifyNovuSignature(legacyV1Header(body), body, KEY)).toBe(true);
  });

  it('refuses a changed body, a wrong secret, a missing header and an expired header', async () => {
    const header = await novuSign(body);

    expect(verifyNovuSignature(header, `${body} `, KEY)).toBe(false);
    expect(verifyNovuSignature(header, body, OLD_KEY)).toBe(false);
    expect(verifyNovuSignature(null, body, KEY)).toBe(false);
    expect(verifyNovuSignature(legacyV1Header(body, Date.now() - 6 * MINUTE), body, KEY)).toBe(false);
  });

  it('fails closed when called with the object shape of verifyNovuRequest', async () => {
    const header = await novuSign(body);
    const objectCall = verifyNovuSignature as unknown as (args: object) => unknown;

    expect(objectCall({ header, secretKeys: [KEY], request: { method: 'POST', url: agentEventUrl(), body } })).toBe(
      false
    );
  });
});
