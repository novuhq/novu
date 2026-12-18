import { createHmac } from 'node:crypto';
import { signNovuRequest } from '@novu/bridge-signature';
import { describe, expect, it } from 'vitest';
import { WebhookHandler } from './webhook-handler.js';

const SIGNING_SECRET = 'current_secret';
const WEBHOOK_URL = 'https://api.novu.test/v1/agents/agent-id/webhook/email';

const email = { messageId: 'msg_1', from: { address: 'sender@example.com' } };
const body = JSON.stringify(email);

function novuSign(): Promise<string> {
  return signNovuRequest({
    secretKeys: [SIGNING_SECRET],
    request: { method: 'POST', url: new URL(WEBHOOK_URL), signedParams: [], body },
  });
}

/** The header an older Novu sent: `t` and one hex `v1` over `t.body`, nothing else. */
function legacyV1Header(): string {
  const now = Date.now();

  return `t=${now},v1=${createHmac('sha256', SIGNING_SECRET).update(`${now}.${body}`).digest('hex')}`;
}

function buildRequest(signatureHeader: string, options: { payload?: string; method?: string; url?: string } = {}) {
  return new Request(options.url ?? WEBHOOK_URL, {
    method: options.method ?? 'POST',
    headers: { 'novu-signature': signatureHeader },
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

  it('refuses the same JSON sent with different bytes', async () => {
    expect(await statusOf(buildRequest(await novuSign(), { payload: JSON.stringify(email, null, 2) }))).toBe(401);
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
});
