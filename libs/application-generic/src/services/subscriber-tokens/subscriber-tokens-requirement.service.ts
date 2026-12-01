import { Injectable } from '@nestjs/common';
import { EnvironmentRepository } from '@novu/dal';
import { FeatureFlagsKeysEnum, isSubscriberTokensRequired } from '@novu/shared';
import { FeatureFlagsService } from '../feature-flags';
import { InMemoryLRUCacheService, InMemoryLRUCacheStore } from '../in-memory-lru-cache';

type EnvironmentScope = { organizationId: string; environmentId: string };

/** The IS_SUBSCRIBER_TOKENS_ENABLED flag for an environment. */
export function isSubscriberTokensEnabled({
  featureFlagsService,
  organizationId,
  environmentId,
}: EnvironmentScope & { featureFlagsService: Pick<FeatureFlagsService, 'getFlag'> }): Promise<boolean> {
  return featureFlagsService.getFlag({
    key: FeatureFlagsKeysEnum.IS_SUBSCRIBER_TOKENS_ENABLED,
    defaultValue: false,
    environment: { _id: environmentId },
    organization: { _id: organizationId },
  });
}

function cacheKey({ organizationId, environmentId }: EnvironmentScope): string {
  return `${organizationId}:${environmentId}`;
}

/**
 * Whether an environment refuses subscriber sessions without a signed subscriber token.
 * IS_SUBSCRIBER_TOKENS_ENABLED stays the kill switch: with the flag off this is false and nothing is read.
 * The stored setting is cached per process for a minute, so a change reaches every instance within a minute.
 */
@Injectable()
export class SubscriberTokensRequirement {
  constructor(
    private featureFlagsService: FeatureFlagsService,
    private inMemoryLRUCacheService: InMemoryLRUCacheService,
    private environmentRepository: EnvironmentRepository
  ) {}

  async isRequired(scope: EnvironmentScope): Promise<boolean> {
    if (!(await isSubscriberTokensEnabled({ featureFlagsService: this.featureFlagsService, ...scope }))) {
      return false;
    }

    return this.inMemoryLRUCacheService.get(
      InMemoryLRUCacheStore.SUBSCRIBER_TOKENS_REQUIRED,
      cacheKey(scope),
      async () =>
        isSubscriberTokensRequired(
          await this.environmentRepository.findOne(
            { _id: scope.environmentId, _organizationId: scope.organizationId },
            'subscriberTokens'
          )
        )
    );
  }

  invalidate(scope: EnvironmentScope): void {
    this.inMemoryLRUCacheService.invalidate(InMemoryLRUCacheStore.SUBSCRIBER_TOKENS_REQUIRED, cacheKey(scope));
  }
}
