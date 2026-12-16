import { Injectable, Logger } from '@nestjs/common';
import { EnvironmentRepository } from '@novu/dal';
import {
  FeatureFlagsKeysEnum,
  isSubscriberTokensRequired,
  SUBSCRIBER_TOKENS_DOCS_URL,
  SubscriberSessionAuthMethodEnum,
} from '@novu/shared';
import { FeatureFlagsService } from '../feature-flags';
import { InMemoryLRUCacheService, InMemoryLRUCacheStore } from '../in-memory-lru-cache';

type EnvironmentScope = { organizationId: string; environmentId: string };

/** The `error` code of every response that refuses a browser session for a subscriber token reason. */
export enum SubscriberTokenErrorEnum {
  REQUIRED = 'subscriber_token_required',
  INVALID = 'subscriber_token_invalid',
  EXPIRED = 'subscriber_token_expired',
  DISABLED = 'subscriber_tokens_disabled',
}

export const SUBSCRIBER_TOKEN_REQUIRED = {
  error: SubscriberTokenErrorEnum.REQUIRED,
  message:
    'This environment requires signed subscriber tokens, and this session has none. Pass tokenEndpoint (or getToken) ' +
    'to the Inbox so it gets a subscriber token from your backend, which creates it with the Novu secret key. ' +
    `How to set it up: ${SUBSCRIBER_TOKENS_DOCS_URL}`,
} as const;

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
