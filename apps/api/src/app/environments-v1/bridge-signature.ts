import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpHeaderKeysEnum, SIGNATURE_TIMESTAMP_TOLERANCE } from '@novu/framework/internal';
import type { Request } from 'express';

/**
 * Check a Novu-managed Bridge request's `novu-signature` header, the same way the framework handler does:
 * `t=<unix-ms>,v1=<hmac>[,v1=<hmac>...]` over `${t}.${JSON.stringify(body)}`, within the timestamp tolerance,
 * matching any `v1` against any active secret key.
 *
 * The bridge client runs this before it reads the database to build a workflow, so a request that
 * is not signed for the environment cannot make the API load or touch its workflows. The framework
 * handler still verifies the signature again afterwards and sends the error response.
 */
export function hasValidBridgeSignature(
  req: Pick<Request, 'headers' | 'body'>,
  secretKeys: readonly string[],
  now: number = Date.now()
): boolean {
  const rawHeader = req.headers[HttpHeaderKeysEnum.NOVU_SIGNATURE];
  const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!header || secretKeys.length === 0) {
    return false;
  }

  const { t, v1s } = parseSignatureHeader(header);
  if (t === undefined || v1s.length === 0) {
    return false;
  }

  if (t < now - SIGNATURE_TIMESTAMP_TOLERANCE || t > now + SIGNATURE_TIMESTAMP_TOLERANCE) {
    return false;
  }

  const signedPayload = `${t}.${JSON.stringify(req.body)}`;

  return secretKeys.some((secretKey) => {
    const expected = Buffer.from(createHmac('sha256', secretKey).update(signedPayload).digest('hex'));

    return v1s.some((candidate) => {
      const received = Buffer.from(candidate);

      return received.length === expected.length && timingSafeEqual(received, expected);
    });
  });
}

function parseSignatureHeader(header: string): { t?: number; v1s: string[] } {
  let tRaw: string | undefined;
  const v1s: string[] = [];

  for (const rawPart of header.split(',')) {
    const part = rawPart.trim();
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }

    const key = part.slice(0, eqIdx);
    const value = part.slice(eqIdx + 1);
    if (!value) {
      continue;
    }

    if (key === 'v1') {
      v1s.push(value);
    } else if (key === 't' && tRaw === undefined) {
      tRaw = value;
    }
  }

  const t = tRaw === undefined ? Number.NaN : Number(tRaw);

  return { t: Number.isFinite(t) ? t : undefined, v1s };
}
