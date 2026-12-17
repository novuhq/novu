import { NOVU_SIGNATURE_HEADER, verifyNovuSignature } from '@novu/bridge-signature';
import type { AgentBridgeRequest } from './types.js';

export interface ParseResult {
  request: AgentBridgeRequest | null;
  status: number;
}

interface SignatureOptions {
  toleranceMs?: number;
  requireV2?: boolean;
}

/**
 * Verifies `novu-signature` over the method, URL and *raw* body, then parses the `AgentBridgeRequest`. The body is
 * read once with `request.text()`: the signature covers those exact bytes.
 */
export class WebhookHandler {
  constructor(
    private readonly bridgeSecret: string,
    private readonly options: SignatureOptions = {}
  ) {}

  async parseAndVerify(request: Request): Promise<ParseResult> {
    const rawBody = await request.text();
    const verified = await verifyNovuSignature({
      header: request.headers.get(NOVU_SIGNATURE_HEADER),
      secretKeys: [this.bridgeSecret],
      request: { method: request.method, url: new URL(request.url), body: rawBody },
      requireV2: this.options.requireV2,
      toleranceMs: this.options.toleranceMs,
    });
    if (!verified.ok) {
      return { request: null, status: 401 };
    }

    let parsed: AgentBridgeRequest;
    try {
      parsed = JSON.parse(rawBody) as AgentBridgeRequest;
    } catch {
      return { request: null, status: 400 };
    }

    if (!parsed || typeof parsed !== 'object' || !parsed.conversationId || !parsed.event) {
      return { request: null, status: 400 };
    }

    return { request: parsed, status: 200 };
  }
}
