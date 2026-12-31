/**
 * A `skipSaveToCache` predicate for `@CachedResponse` entity lookups: a miss (`null` or `undefined`) is not stored.
 * A stored miss hides an entity that is created after the lookup, until the TTL ends: the miss can be
 * written after the creation's invalidation, and not every creation path invalidates the key.
 */
export function isMissingEntity(response: unknown): response is null | undefined {
  return response === null || response === undefined;
}
