import { NOVU_SIGNATURE_HEADER, type VerifyFailure, verifyNovuSignature } from '@novu/bridge-signature';
import type { AgentBridgeRequest } from './types.js';

const decoder = new TextDecoder();

/** Why a bridge request was refused with 401. `agent-mismatch`: Novu signed it for another agent. */
export type RefusalReason = VerifyFailure | 'agent-mismatch';

export type ParseResult =
  | { request: AgentBridgeRequest; status: 200 }
  | { request: null; status: 400 }
  | { request: null; status: 401; reason: RefusalReason };

interface SignatureOptions {
  toleranceMs?: number;
  requireV2?: boolean;
}

/**
 * Verifies `novu-signature` over the method, URL and *raw* body bytes, then parses the `AgentBridgeRequest`. The body
 * is read once with `request.arrayBuffer()`: `text()` would drop a leading BOM, so the hash wouldn't cover the exact
 * bytes.
 *
 * Every agent in an environment shares the secret, so a valid signature alone does not say the request is for this
 * agent. The signed `agentId` query param (v2) and the body's `agentId` (v1 signs only the body) must both name it.
 */
export class WebhookHandler {
  constructor(
    private readonly bridgeSecret: string,
    private readonly agentIdentifier: string,
    private readonly options: SignatureOptions = {}
  ) {}

  async parseAndVerify(request: Request): Promise<ParseResult> {
    const rawBody = new Uint8Array(await request.arrayBuffer());
    const url = new URL(request.url);
    const verified = await verifyNovuSignature({
      header: request.headers.get(NOVU_SIGNATURE_HEADER),
      secretKeys: [this.bridgeSecret],
      request: { method: request.method, url, body: rawBody },
      requireV2: this.options.requireV2,
      toleranceMs: this.options.toleranceMs,
    });
    if (!verified.ok) {
      return { request: null, status: 401, reason: verified.reason };
    }

    const urlAgentId = url.searchParams.get('agentId');
    if (urlAgentId !== null && urlAgentId !== this.agentIdentifier) {
      return { request: null, status: 401, reason: 'agent-mismatch' };
    }

    let parsed: AgentBridgeRequest;
    try {
      parsed = JSON.parse(decoder.decode(rawBody)) as AgentBridgeRequest;
    } catch {
      return { request: null, status: 400 };
    }

    if (!parsed || typeof parsed !== 'object' || !parsed.conversationId || !parsed.event) {
      return { request: null, status: 400 };
    }

    if (parsed.agentId !== this.agentIdentifier) {
      return { request: null, status: 401, reason: 'agent-mismatch' };
    }

    return { request: parsed, status: 200 };
  }
}
