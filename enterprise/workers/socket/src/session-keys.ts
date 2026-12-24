import type { IEnv } from './types';

const TOKEN_SIGNING_ALGORITHMS = {
  ES256: { name: 'ECDSA', namedCurve: 'P-256' },
} as const satisfies Record<string, SubtleCryptoImportKeyAlgorithm>;

export type TokenSigningAlgorithm = keyof typeof TOKEN_SIGNING_ALGORITHMS;

export function isTokenSigningAlgorithm(alg: unknown): alg is TokenSigningAlgorithm {
  return typeof alg === 'string' && Object.prototype.hasOwnProperty.call(TOKEN_SIGNING_ALGORITHMS, alg);
}

const JWKS_PATH = '/.well-known/jwks.json';
const FETCH_TIMEOUT_MS = 5_000;
const REFETCH_INTERVAL_MS = 30_000;
const MAX_AGE_MS = 5 * 60_000;
// Without a successful refresh for this long, loaded keys stop verifying: a key removed meanwhile must not stay trusted
const TRUST_WINDOW_MS = 60 * 60_000;

type PublicKeys = ReadonlyMap<string, { alg: TokenSigningAlgorithm; key: CryptoKey }>;

interface IPublishedKey {
  kid: string;
  alg: TokenSigningAlgorithm;
  jwk: JsonWebKey;
}

function parsePublishedKey(entry: unknown): IPublishedKey | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }

  const { kid, alg, kty, crv, x, y } = entry as Record<string, unknown>;
  if (typeof kid !== 'string' || !kid || !isTokenSigningAlgorithm(alg)) {
    return undefined;
  }
  if (typeof kty !== 'string' || typeof crv !== 'string' || typeof x !== 'string' || typeof y !== 'string') {
    return undefined;
  }

  return { kid, alg, jwk: { kty, crv, x, y } };
}

async function importPublicKey(entry: unknown): Promise<[string, { alg: TokenSigningAlgorithm; key: CryptoKey }] | []> {
  const published = parsePublishedKey(entry);
  if (!published) {
    return [];
  }

  try {
    const key = await crypto.subtle.importKey('jwk', published.jwk, TOKEN_SIGNING_ALGORITHMS[published.alg], false, [
      'verify',
    ]);

    return [published.kid, { alg: published.alg, key }];
  } catch {
    return [];
  }
}

async function fetchPublicKeys(apiUrl: string): Promise<PublicKeys> {
  const response = await fetch(`${apiUrl}${JWKS_PATH}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }

  const { keys } = await response.json<{ keys?: unknown }>();
  if (!Array.isArray(keys)) {
    throw new Error('the JWKS has no keys array');
  }

  const imported = await Promise.all(keys.map(importPublicKey));

  return new Map(imported.filter((entry) => entry.length === 2));
}

interface IKeyCache {
  apiUrl: string;
  keys: PublicKeys;
  fetchedAt?: number;
  attemptedAt?: number;
  inFlight?: Promise<void>;
}

let cache: IKeyCache | undefined;

// A download still pending a refetch interval later belongs to a canceled request and never settles
function refresh(current: IKeyCache): Promise<void> {
  current.attemptedAt = Date.now();
  const download: Promise<void> = fetchPublicKeys(current.apiUrl)
    .then((keys) => {
      if (current.inFlight !== download) {
        return;
      }
      current.keys = keys;
      current.fetchedAt = Date.now();
    })
    .catch((error) =>
      console.error(`Failed to fetch the token signing keys from ${current.apiUrl}${JWKS_PATH}:`, error)
    )
    .finally(() => {
      if (current.inFlight === download) {
        current.inFlight = undefined;
      }
    });
  current.inFlight = download;

  return download;
}

// Waiters stop at the fetch timeout, in case the request that started the download was cancelled with it
function settled(download: Promise<void>): Promise<void> {
  return Promise.race([download, new Promise<void>((resolve) => setTimeout(resolve, FETCH_TIMEOUT_MS))]);
}

export async function getPublicKey(env: IEnv, alg: TokenSigningAlgorithm, kid: string): Promise<CryptoKey | undefined> {
  const apiUrl = env.API_URL;
  if (!apiUrl) {
    console.error('API_URL is not configured: sessions started with a subscriber token are refused');

    return undefined;
  }

  if (cache?.apiUrl !== apiUrl) {
    cache = { apiUrl, keys: new Map() };
  }

  const current = cache;
  const now = Date.now();
  const isStale = !current.keys.has(kid) || current.fetchedAt === undefined || now - current.fetchedAt >= MAX_AGE_MS;
  const mayFetch = current.attemptedAt === undefined || now - current.attemptedAt >= REFETCH_INTERVAL_MS;
  if (isStale && mayFetch) {
    await refresh(current);
  } else if (isStale && current.inFlight) {
    await settled(current.inFlight);
  }

  if (current.fetchedAt === undefined || Date.now() - current.fetchedAt >= TRUST_WINDOW_MS) {
    return undefined;
  }

  const found = current.keys.get(kid);

  return found?.alg === alg ? found.key : undefined;
}
