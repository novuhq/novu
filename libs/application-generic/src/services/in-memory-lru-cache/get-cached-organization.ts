import type { CommunityOrganizationRepository, OrganizationEntity } from '@novu/dal';
import { InMemoryLRUCacheService } from './in-memory-lru-cache.service';
import { InMemoryLRUCacheStore } from './in-memory-lru-cache.store';

/**
 * The full organization document through the in-memory LRU cache (gated by `IS_LRU_CACHE_ENABLED`, one-minute TTL),
 * keyed by organization ID: the same entry the framework workflow construction reads, so the organization is read at
 * most once per minute per process.
 */
export function getCachedOrganization(
  inMemoryLRUCacheService: InMemoryLRUCacheService,
  organizationRepository: Pick<CommunityOrganizationRepository, 'findById'>,
  { organizationId, environmentId }: { organizationId: string; environmentId?: string }
): Promise<OrganizationEntity | null> {
  return inMemoryLRUCacheService.get(
    InMemoryLRUCacheStore.ORGANIZATION,
    organizationId,
    () => organizationRepository.findById(organizationId),
    { organizationId, environmentId }
  );
}
