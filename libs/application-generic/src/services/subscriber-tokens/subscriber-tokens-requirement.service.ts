import { Injectable, Logger } from '@nestjs/common';
import { EnvironmentRepository } from '@novu/dal';
import { FeatureFlagsKeysEnum, isSubscriberTokensRequired, SubscriberSessionAuthMethodEnum } from '@novu/shared';
import { FeatureFlagsService } from '../feature-flags';
import { InMemoryLRUCacheService, InMemoryLRUCacheStore } from '../in-memory-lru-cache';

type EnvironmentScope = { organizationId: string; environmentId: string };

export const SUBSCRIBER_TOKEN_REQUIRED = {
  error: 'subscriber_token_required',
  message:
    'This environment requires signed subscriber tokens. Sign the session with a subscriber token (tokenEndpoint or getToken).',
} as const;

/** `environmentId` is left out only for an environment that doesn't exist yet. */
export function isSubscriberTokensEnabled({
  featureFlagsService,
  organizationId,
  environmentId,
}: {
  organizationId: string;
  environmentId?: string;
  featureFlagsService: Pick<FeatureFlagsService, 'getFlag'>;
}): Promise<boolean> {
  return featureFlagsService.getFlag({
    key: FeatureFlagsKeysEnum.IS_SUBSCRIBER_TOKENS_ENABLED,
    defaultValue: false,
    ...(environmentId && { environment: { _id: environmentId } }),
    organization: { _id: organizationId },
  });
}

function cacheKey({ organizationId, environmentId }: EnvironmentScope): string {
  return `${organizationId}:${environmentId}`;
}

@Injectable()
export class SubscriberTokensRequirement {
  constructor(
    private featureFlagsService: FeatureFlagsService,
    private inMemoryLRUCacheService: InMemoryLRUCacheService,
    private environmentRepository: EnvironmentRepository
  ) {}

  /** `fresh` skips this process's cache, for callers that cache the answer themselves. */
  async isRequired(scope: EnvironmentScope, { fresh = false }: { fresh?: boolean } = {}): Promise<boolean> {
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
        ),
      { skipCache: fresh }
    );
  }

  // Delivery only: sockets were admitted at connect, so an unread requirement must not close them all
  async isRequiredForDelivery(scope: EnvironmentScope): Promise<boolean> {
    try {
      return await this.isRequired(scope);
    } catch (error) {
      Logger.error(
        error,
        'Failed to read the subscriber tokens requirement, keeping sockets open',
        'SubscriberTokensRequirement'
      );

      return false;
    }
  }

  async refusesSession({
    authMethod,
    ...scope
  }: EnvironmentScope & { authMethod?: SubscriberSessionAuthMethodEnum }): Promise<boolean> {
    return authMethod !== SubscriberSessionAuthMethodEnum.TOKEN && this.isRequired(scope);
  }

  invalidate(scope: EnvironmentScope): void {
    this.inMemoryLRUCacheService.invalidate(InMemoryLRUCacheStore.SUBSCRIBER_TOKENS_REQUIRED, cacheKey(scope));
  }
}
