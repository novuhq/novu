import { createHmac, timingSafeEqual } from 'node:crypto';

const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes
const MAX_FUTURE_SKEW_MS = 30 * 1000; // 30s tolerance for clock drift

export interface VerifyOptions {
  maxAgeMs?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
}

/**
 * @deprecated Use `verifyNovuRequest`, which also checks the `v2` signature over the method and signed query params,
 * so a captured header can't be replayed to another agent or event. This checks only `v1` (timestamp and body).
 *
 * Verify the `v1` field of the `novu-signature` header Novu builds with `signNovuRequest`
 * (`@novu/bridge-signature`):
 *
 *   header  = `t=<timestamp>,v1=<hmac-hex>[,v1=<hmac-hex>...]`
 *   message = `<timestamp>.<rawBody>`
 *   hmac    = HMAC-SHA256(secret, message) as lowercase hex
 *
 * One `v1` is present per active secret key during a rolling rotation. The
 * request is authentic when any `v1` matches `secret`.
 *
 * The timestamp is milliseconds since epoch. `rawBody` MUST be the exact bytes of
 * the request body — Novu signs `JSON.stringify(payload)` and sends those same
 * bytes (`safeOutboundJsonRequest` ends with `JSON.stringify(body)`), so verifying
 * against `request.text()` is byte-identical.
 */
export function verifyNovuSignature(
  signatureHeader: string | null,
  rawBody: string,
  secret: string,
  options: VerifyOptions = {}
): boolean {
  if (typeof signatureHeader !== 'string' || typeof rawBody !== 'string' || typeof secret !== 'string') {
    return false;
  }

  const parts = signatureHeader.split(',');
  const timestampPart = parts.find((p) => p.startsWith('t='));
  const receivedHmacs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!timestampPart || receivedHmacs.length === 0) {
    return false;
  }

  const timestamp = timestampPart.slice(2);

  const now = options.now?.() ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const age = now - Number(timestamp);
  if (Number.isNaN(age) || age > maxAgeMs || age < -MAX_FUTURE_SKEW_MS) {
    return false;
  }

  const expectedHmac = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const expected = Buffer.from(expectedHmac, 'hex');
  let matched = false;

  for (const receivedHmac of receivedHmacs) {
    if (receivedHmac.length !== expectedHmac.length) {
      continue;
    }

    const received = Buffer.from(receivedHmac, 'hex');
    if (received.length !== expected.length) {
      continue;
    }

    if (timingSafeEqual(received, expected)) {
      matched = true;
    }
  }

  return matched;
}
