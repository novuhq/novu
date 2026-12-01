import { HttpException, HttpStatus } from '@nestjs/common';
import type { CacheService } from '@novu/application-generic';

/**
 * Lookups one organization may make per window against a provider's API from a connect form. The form asks once per
 * pasted key, so this is far above real use and only stops a script from sending the provider unbounded requests
 * from Novu's servers. Dashboard routes skip the API rate limiter, so these routes keep their own.
 */
const LOOKUPS_PER_WINDOW = 30;
const LOOKUP_WINDOW_SECONDS = 60;

/**
 * A fixed window per organization and lookup. Without a cache it lets the lookup through, as the rest of
 * CacheService does.
 */
export async function assertProviderLookupLimit(
  cacheService: CacheService,
  { keyPrefix, organizationId, message }: { keyPrefix: string; organizationId: string; message: string }
): Promise<void> {
  const window = Math.floor(Date.now() / (LOOKUP_WINDOW_SECONDS * 1000));
  const key = `${keyPrefix}:${organizationId}:${window}`;
  // No jitter: CacheService varies TTLs by default, and a counter gone before its minute ends would allow 30 more.
  const started = await cacheService.setIfNotExist(key, '1', { ttl: LOOKUP_WINDOW_SECONDS, jitter: false });
  if (started) return;
  if (started === undefined) return;

  const count = await cacheService.incrIfExistsAtomic(key);
  if (count !== null && count > LOOKUPS_PER_WINDOW) {
    throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
