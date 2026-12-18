import { NOVU_SIGNATURE_HEADER, verifyNovuSignature } from '@novu/bridge-signature';
import type { EmailWebhookPayload } from './types.js';

const decoder = new TextDecoder();

interface VerifyResult {
  payload: EmailWebhookPayload | null;
  status: number;
}

export class WebhookHandler {
  constructor(private readonly signingSecret: string) {}

  async parseAndVerify(request: Request): Promise<VerifyResult> {
    const body = new Uint8Array(await request.arrayBuffer());
    const verified = await verifyNovuSignature({
      header: request.headers.get(NOVU_SIGNATURE_HEADER),
      secretKeys: [this.signingSecret],
      request: { method: request.method, url: new URL(request.url), body },
    });
    if (!verified.ok) {
      return { status: 401, payload: null };
    }

    try {
      const payload = JSON.parse(decoder.decode(body)) as EmailWebhookPayload;
      if (!payload.messageId || !payload.from?.address) {
        return { status: 400, payload: null };
      }

      return { status: 200, payload };
    } catch {
      return { status: 400, payload: null };
    }
  }
}
