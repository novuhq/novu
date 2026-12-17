import { createHmac } from 'node:crypto';
import { signNovuRequest } from '@novu/bridge-signature';
import { describe, expect, it } from 'vitest';
import { WebhookHandler } from './webhook-handler.js';

const SIGNING_SECRET = 'current_secret';
const OLD_SECRET = 'previous_secret';
const WEBHOOK_URL = 'https://api.novu.test/v1/agents/agent-id/webhook/email';
const MINUTE = 60_000;

const body = JSON.stringify({ messageId: 'msg_1', from: { address: 'sender@example.com' } });

function novuSign(options: { keys?: string[]; now?: number; payload?: string } = {}): Promise<string> {
  return signNovuRequest({
    secretKeys: options.keys ?? [SIGNING_SECRET],
    request: { method: 'POST', url: new URL(WEBHOOK_URL), signedParams: [], body: options.payload ?? body },
    now: options.now,
  });
}

/** The header an older Novu sent: `t` and one hex `v1` over `t.body`, nothing else. */
function legacyV1Header(now = Date.now(), secret = SIGNING_SECRET): string {
  return `t=${now},v1=${createHmac('sha256', secret).update(`${now}.${body}`).digest('hex')}`;
}

function buildRequest(
  signatureHeader: string | null,
  options: { payload?: string; method?: string; url?: string } = {}
): Request {
  const headers: Record<string, string> = {};
  if (signatureHeader !== null) {
    headers['novu-signature'] = signatureHeader;
  }

  return new Request(options.url ?? WEBHOOK_URL, {
    method: options.method ?? 'POST',
    headers,
    body: options.payload ?? body,
  });
}

async function statusOf(request: Request): Promise<number> {
  return (await new WebhookHandler(SIGNING_SECRET).parseAndVerify(request)).status;
}

describe('WebhookHandler signature verification', () => {
  it('accepts an inbound email signed the way Novu signs it', async () => {
    const result = await new WebhookHandler(SIGNING_SECRET).parseAndVerify(buildRequest(await novuSign()));

    expect(result.status).toBe(200);
    expect(result.payload?.messageId).toBe('msg_1');
  });

  it('refuses a changed body', async () => {
    const tampered = JSON.stringify({ messageId: 'msg_2', from: { address: 'attacker@example.com' } });

    expect(await statusOf(buildRequest(await novuSign(), { payload: tampered }))).toBe(401);
  });

  it('refuses the header replayed with another method', async () => {
    expect(await statusOf(buildRequest(await novuSign(), { method: 'PUT' }))).toBe(401);
  });

  it('refuses the header replayed with a bridge action added to the URL', async () => {
    expect(await statusOf(buildRequest(await novuSign(), { url: `${WEBHOOK_URL}?action=agent-event` }))).toBe(401);
  });

  it('accepts a v1-only header from an older Novu', async () => {
    expect(await statusOf(buildRequest(legacyV1Header()))).toBe(200);
  });

  it('refuses a v1-only header with no v1 for this secret', async () => {
    expect(await statusOf(buildRequest(legacyV1Header(Date.now(), OLD_SECRET)))).toBe(401);
  });

  it('refuses a header 5 min 1 s old', async () => {
    expect(await statusOf(buildRequest(await novuSign({ now: Date.now() - 5 * MINUTE - 1000 })))).toBe(401);
  });

  it('refuses a header 5 min 1 s in the future', async () => {
    expect(await statusOf(buildRequest(await novuSign({ now: Date.now() + 5 * MINUTE + 1000 })))).toBe(401);
  });

  it('accepts a header 4 min 50 s old', async () => {
    expect(await statusOf(buildRequest(await novuSign({ now: Date.now() - 4 * MINUTE - 50_000 })))).toBe(200);
  });

  it('accepts a header 1 min in the future (clock skew inside the window)', async () => {
    expect(await statusOf(buildRequest(await novuSign({ now: Date.now() + MINUTE })))).toBe(200);
  });

  it('accepts a header signed during a key rotation, in either key order', async () => {
    expect(await statusOf(buildRequest(await novuSign({ keys: [OLD_SECRET, SIGNING_SECRET] })))).toBe(200);
    expect(await statusOf(buildRequest(await novuSign({ keys: [SIGNING_SECRET, OLD_SECRET] })))).toBe(200);
  });

  it('refuses a wrong v2 even when the v1 next to it is right', async () => {
    const now = Date.now();
    const v2FromOtherKey = (await novuSign({ keys: ['unrelated_secret'], now }))
      .split(',')
      .find((field) => field.startsWith('v2='));

    expect(await statusOf(buildRequest(`${legacyV1Header(now)},${v2FromOtherKey}`))).toBe(401);
  });

  it('refuses a request without a novu-signature header', async () => {
    expect(await statusOf(buildRequest(null))).toBe(401);
  });
});
