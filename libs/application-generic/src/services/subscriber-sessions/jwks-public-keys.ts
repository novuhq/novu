import { KeyObject } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { parsePublicSigningJwk, TokenSigningAlgorithm } from './token-signing-algorithms';
import { PublicKeyLookup } from './verify-subscriber-session';

const LOG_CONTEXT = 'JwksPublicKeys';
const FETCH_TIMEOUT_MS = 5_000;
export const JWKS_REFETCH_INTERVAL_MS = 30_000;
export const JWKS_MAX_AGE_MS = 5 * 60_000;
/** Without a successful refresh for this long, loaded keys stop verifying: a key removed meanwhile must not stay trusted. */
export const JWKS_TRUST_WINDOW_MS = 60 * 60_000;
export const JWKS_PATH = '/.well-known/jwks.json';

type KeysByKid = ReadonlyMap<string, { alg: TokenSigningAlgorithm; key: KeyObject }>;

async function fetchKeys(url: string): Promise<KeysByKid> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }

  const { keys } = (await response.json()) as { keys?: unknown };
  if (!Array.isArray(keys)) {
    throw new Error(`${url} returned no keys array`);
  }

  return new Map(
    keys.flatMap((jwk) => {
      const parsed = parsePublicSigningJwk(jwk);

      return parsed ? [[parsed.kid, { alg: parsed.alg, key: parsed.key }] as const] : [];
    })
  );
}

function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') {
    end -= 1;
  }

  return url.slice(0, end);
}

export function createJwksPublicKeys(apiRootUrl: string, { now = Date.now } = {}): PublicKeyLookup {
  const url = `${withoutTrailingSlashes(apiRootUrl)}${JWKS_PATH}`;
  let keys: KeysByKid = new Map();
  let fetchedAt: number | undefined;
  let lastFetchAt: number | undefined;
  let inFlight: Promise<void> | undefined;

  const refresh = () => {
    inFlight ??= fetchKeys(url)
      .then((fetched) => {
        keys = fetched;
        fetchedAt = now();
      })
      .catch((error) => Logger.error(error, `Could not fetch the token signing keys from ${url}`, LOG_CONTEXT))
      .finally(() => {
        inFlight = undefined;
      });

    return inFlight;
  };

  const isStale = (kid: string) => !keys.has(kid) || fetchedAt === undefined || now() - fetchedAt >= JWKS_MAX_AGE_MS;
  const mayFetch = () => lastFetchAt === undefined || now() - lastFetchAt >= JWKS_REFETCH_INTERVAL_MS;

  return async (alg, kid) => {
    if (isStale(kid) && mayFetch()) {
      lastFetchAt = now();
      await refresh();
    } else if (isStale(kid) && inFlight) {
      await inFlight;
    }

    if (fetchedAt === undefined || now() - fetchedAt >= JWKS_TRUST_WINDOW_MS) {
      return undefined;
    }

    const found = keys.get(kid);

    return found?.alg === alg ? found.key : undefined;
  };
}
