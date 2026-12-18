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
 * set on it: the signed values are read back from `url`, so they equal what goes on the wire by construction. Reserved
 * params the configured URL already carries are signed too. A request whose params Novu doesn't control passes neither. `body` is the exact text sent; omit it when the request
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

const V2_DOMAIN = 'novu-bridge-v2';
const PARAM_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
const TIMESTAMP = /^\d+$/;
const encoder = new TextEncoder();

export async function signNovuRequest(args: {
  secretKeys: string | readonly string[];
  request: SignedRequest;
  now?: number;
}): Promise<string> {
  const secrets = typeof args.secretKeys === 'string' ? [args.secretKeys] : args.secretKeys;
  if (secrets.length === 0) {
    throw new Error('At least one secret key is required to sign a novu-signature header');
  }

  const { method, url, signedParams = [], body } = args.request;
  const invalid = signedParams.find((name) => !PARAM_NAME.test(name));
  if (invalid !== undefined) {
    throw new Error(`Query parameter "${invalid}" can't be signed: names must match ${PARAM_NAME}`);
  }

  const t = Math.floor(args.now ?? Date.now());
  const presentReserved = NOVU_RESERVED_QUERY_PARAMS.filter((name) => url?.searchParams.has(name));
  const q = [...new Set([...signedParams, ...presentReserved])].sort();
  const bodyBytes = toBytes(body);
  const v1Input = v1SigningInput(t, bodyBytes);
  const v2Input = await v2SigningInput(t, method, canonicalQuery(url?.searchParams, q), bodyBytes);
  const keys = await Promise.all(secrets.map(importHmacKey));

  const v1 = await Promise.all(keys.map(async (key) => `v1=${toHex(await hmac(key, v1Input))}`));
  const v2 = await Promise.all(keys.map(async (key) => `v2=${toBase64Url(await hmac(key, v2Input))}`));
  const fields = [`t=${t}`, ...v1, ...v2];
  if (q.length > 0) {
    fields.push(`q=${q.join('.')}`);
  }

  return fields.join(',');
}

export async function verifyNovuSignature(args: {
  header: string | null | undefined;
  secretKeys: readonly string[];
  request: ReceivedRequest;
  requireV2?: boolean;
  toleranceMs?: number;
  now?: number;
}): Promise<VerifyResult> {
  if (!args.header) {
    return fail('missing');
  }

  if (args.secretKeys.length === 0) {
    return fail('no-keys');
  }

  const parsed = parseHeader(args.header);
  if (!parsed) {
    return fail('malformed');
  }

  const now = args.now ?? Date.now();
  if (Math.abs(now - parsed.t) > (args.toleranceMs ?? SIGNATURE_TOLERANCE_MS)) {
    return fail('expired');
  }

  const { method, url } = args.request;
  const bodyBytes = toBytes(args.request.body);

  if (parsed.v2.length > 0) {
    if (!queryMatchesSignedList(url.searchParams, parsed.q)) {
      return fail('mismatch');
    }

    const input = await v2SigningInput(parsed.t, method, canonicalQuery(url.searchParams, parsed.q), bodyBytes);

    return (await anyKeyMatches(args.secretKeys, input, parsed.v2, toBase64Url))
      ? { ok: true, version: 'v2' }
      : fail('mismatch');
  }

  if (args.requireV2) {
    return fail('v2-required');
  }

  const input = v1SigningInput(parsed.t, bodyBytes);

  return (await anyKeyMatches(args.secretKeys, input, parsed.v1, toHex))
    ? { ok: true, version: 'v1' }
    : fail('mismatch');
}

interface ParsedHeader {
  t: number;
  v1: string[];
  v2: string[];
  q: string[];
}

function parseHeader(header: string): ParsedHeader | null {
  const fields = header.split(',').map((field) => {
    const separator = field.indexOf('=');

    return separator === -1
      ? { name: '', value: '' }
      : { name: field.slice(0, separator).trim(), value: field.slice(separator + 1).trim() };
  });
  const values = (name: string) => fields.filter((field) => field.name === name).map((field) => field.value);

  const timestamps = values('t');
  const v1 = values('v1');
  const v2 = values('v2');
  const q = values('q').flatMap((list) => list.split('.'));

  if (timestamps.length !== 1 || !TIMESTAMP.test(timestamps[0])) {
    return null;
  }

  if (v1.length === 0 && v2.length === 0) {
    return null;
  }

  if (!q.every((name) => PARAM_NAME.test(name))) {
    return null;
  }

  return { t: Number(timestamps[0]), v1, v2, q };
}

/**
 * A reserved param outside `q`, any listed or reserved param sent twice, or its bracket form (`name[]`) fails: the
 * header doesn't cover it, and frameworks disagree on which duplicate they read (Express's extended parser merges
 * `name[]` into `name`).
 */
function queryMatchesSignedList(searchParams: URLSearchParams, q: readonly string[]): boolean {
  const guarded = new Set([...q, ...NOVU_RESERVED_QUERY_PARAMS]);
  for (const name of guarded) {
    const count = searchParams.getAll(name).length;
    if (count > 1 || (count === 1 && !q.includes(name))) {
      return false;
    }
  }

  for (const key of searchParams.keys()) {
    const bracket = key.indexOf('[');
    if (bracket > 0 && guarded.has(key.slice(0, bracket))) {
      return false;
    }
  }

  return true;
}

function v1SigningInput(t: number, bodyBytes: Uint8Array): Uint8Array {
  const prefix = encoder.encode(`${t}.`);
  const body = bodyBytes.length > 0 ? bodyBytes : encoder.encode('{}');
  const input = new Uint8Array(prefix.length + body.length);
  input.set(prefix);
  input.set(body, prefix.length);

  return input;
}

function canonicalQuery(searchParams: URLSearchParams | undefined, q: readonly string[]): string {
  return q.map((name) => `${encodeURIComponent(name)}=${encodeURIComponent(searchParams?.get(name) ?? '')}`).join('&');
}

async function v2SigningInput(t: number, method: string, query: string, bodyBytes: Uint8Array): Promise<Uint8Array> {
  const bodyHash = toBase64Url(await crypto.subtle.digest('SHA-256', bodyBytes as BufferSource));

  return encoder.encode(`${V2_DOMAIN}\n${t}\n${method.toUpperCase()}\n${query}\n${bodyHash}`);
}

async function anyKeyMatches(
  secrets: readonly string[],
  input: Uint8Array,
  signatures: readonly string[],
  encode: (bytes: ArrayBuffer) => string
): Promise<boolean> {
  let matched = false;
  for (const secret of secrets) {
    const expected = encode(await hmac(await importHmacKey(secret), input));
    for (const signature of signatures) {
      matched = constantTimeEqual(expected, signature) || matched;
    }
  }

  return matched;
}

function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function hmac(key: CryptoKey, input: Uint8Array): Promise<ArrayBuffer> {
  return crypto.subtle.sign('HMAC', key, input as BufferSource);
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < left.length; i++) {
    diff |= left[i] ^ (right[i % right.length] ?? 0);
  }

  return diff === 0;
}

function toBytes(body: string | Uint8Array | undefined): Uint8Array {
  if (body === undefined) {
    return new Uint8Array(0);
  }

  return typeof body === 'string' ? encoder.encode(body) : body;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);

  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fail(reason: VerifyFailure): VerifyResult {
  return { ok: false, reason };
}
