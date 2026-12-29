import { SIGNATURE_TIMESTAMP_TOLERANCE } from '../constants/api.constants';
import {
  SignatureExpiredError,
  SignatureInvalidError,
  SignatureMismatchError,
  SignatureNotFoundError,
  SigningKeyNotFoundError,
} from '../errors';
import { createHmacSubtle, timingSafeEqual } from './crypto.utils';

interface ParsedSignatureHeader {
  t?: number;
  /** First `v1`. Verifiers must check {@link ParsedSignatureHeader.v1s}. */
  v1?: string;
  /** Every `v1` in the header. One per active secret key during rotation. */
  v1s: string[];
}

/**
 * Parse a `Novu-Signature` header into its named fields.
 *
 * Header format: `t=<unix-ms>,v1=<hex-hmac>[,v1=<hex-hmac>...]` (order/whitespace tolerant).
 * Each `v1` is the same payload signed with a different active secret key.
 *
 * Splitting only on `=` was previously used here, which broke the timestamp
 * extraction (`timestamp` ended up as the literal string "t") and silently
 * disabled replay protection. We now split each comma-separated part on the
 * first `=` only and look up fields by name so additional or reordered fields
 * cannot bypass validation.
 */
export function parseSignatureHeader(header: string): ParsedSignatureHeader {
  const fields: Record<string, string> = {};
  const v1s: string[] = [];

  for (const rawPart of header.split(',')) {
    const part = rawPart.trim();
    if (!part) {
      continue;
    }

    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }

    const key = part.slice(0, eqIdx);
    const value = part.slice(eqIdx + 1);
    if (!key || !value) {
      continue;
    }

    if (key === 'v1') {
      v1s.push(value);
    }

    if (!(key in fields)) {
      fields[key] = value;
    }
  }

  const tRaw = fields.t;
  const t = tRaw !== undefined ? Number(tRaw) : Number.NaN;

  return {
    t: Number.isFinite(t) ? t : undefined,
    v1: fields.v1,
    v1s,
  };
}

/**
 * Verify a `Novu-Signature` header for a bridge request body.
 *
 * Signed payload: `${t}.${JSON.stringify(payload)}`. The timestamp must be within
 * {@link SIGNATURE_TIMESTAMP_TOLERANCE} of `now`, and any `v1` may match any of
 * `secretKeys`, which lets a bridge keep a new key while Novu still signs with the
 * original key as well.
 *
 * @throws SignatureNotFoundError, SigningKeyNotFoundError, SignatureInvalidError,
 * SignatureExpiredError or SignatureMismatchError when the request is not signed
 * for these keys.
 */
export async function verifyBridgeSignature(
  payload: unknown,
  header: string | null | undefined,
  secretKeys: readonly string[],
  now: number = Date.now()
): Promise<void> {
  if (!header) {
    throw new SignatureNotFoundError();
  }

  if (secretKeys.length === 0) {
    throw new SigningKeyNotFoundError();
  }

  const parsed = parseSignatureHeader(header);
  if (parsed.v1s.length === 0 || parsed.t === undefined) {
    throw new SignatureInvalidError();
  }

  if (parsed.t < now - SIGNATURE_TIMESTAMP_TOLERANCE || parsed.t > now + SIGNATURE_TIMESTAMP_TOLERANCE) {
    throw new SignatureExpiredError();
  }

  const signedPayload = `${parsed.t}.${JSON.stringify(payload)}`;

  // Compare every pair, without stopping at the first match, so the time taken does not show which key matched.
  let matched = false;
  for (const secretKey of secretKeys) {
    const localHash = await createHmacSubtle(secretKey, signedPayload);

    for (const candidate of parsed.v1s) {
      if (timingSafeEqual(localHash, candidate)) {
        matched = true;
      }
    }
  }

  if (!matched) {
    throw new SignatureMismatchError();
  }
}
