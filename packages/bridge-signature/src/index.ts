export const NOVU_SIGNATURE_HEADER = 'novu-signature';
export const SIGNATURE_TOLERANCE_MS = 300_000;

/**
 * Query parameters a bridge acts on. A verifier rejects a request that carries one of them without it being listed
 * in the header's `q` field, so a captured header can't gain a parameter Novu never set.
 */
export const NOVU_RESERVED_QUERY_PARAMS: readonly string[] = [
  'action',
  'workflowId',
  'stepId',
  'agentId',
  'event',
  'layoutId',
  'jobId',
  'skipLayoutRendering',
  'environmentType',
];

/**
 * What Novu sends. When Novu sets query params, build the URL first, then pass it with the names of the params Novu
 * set on it: the signed values are read back from `url`, so they equal what goes on the wire by construction. A
 * request whose params Novu doesn't control passes neither. `body` is the exact text sent; omit it when the request
 * has no body.
 */
export type SignedRequest = { method: string; body?: string } & (
  | { url: URL; signedParams: readonly string[] }
  | { url?: undefined; signedParams?: undefined }
);

/** What the bridge received. `body`: raw text or bytes when the runtime has them; `undefined` means no body. */
export interface ReceivedRequest {
  method: string;
  url: URL;
  body?: string | Uint8Array;
}

export type VerifyFailure = 'missing' | 'no-keys' | 'malformed' | 'expired' | 'mismatch' | 'v2-required';
export type VerifyResult = { ok: true; version: 'v1' | 'v2' } | { ok: false; reason: VerifyFailure };

export async function signNovuRequest(_args: {
  secretKeys: string | readonly string[];
  request: SignedRequest;
  now?: number;
}): Promise<string> {
  throw new Error('not implemented');
}

export async function verifyNovuSignature(_args: {
  header: string | null | undefined;
  secretKeys: readonly string[];
  request: ReceivedRequest;
  requireV2?: boolean;
  toleranceMs?: number;
  now?: number;
}): Promise<VerifyResult> {
  throw new Error('not implemented');
}
