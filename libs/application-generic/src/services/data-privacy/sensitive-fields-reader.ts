import { Injectable } from '@nestjs/common';
import { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import { createSensitiveFieldMatcher, FeatureFlagsKeysEnum, type SensitiveFieldMatcher } from '@novu/shared';
import { env } from '../../config/env';
import { FeatureFlagsService } from '../feature-flags';
import { InMemoryLRUCacheService } from '../in-memory-lru-cache';
import { getDataPrivacyState } from './data-privacy-state';

export type SensitiveFieldsScope = { organizationId: string; environmentId: string };

/**
 * The words Filter uses in an environment right now: the organization's sensitive fields while Filter is on and its
 * Data privacy settings apply there (`getDataPrivacyState`). Read for the organization, never a member: storing values
 * filtered is the organization's policy, so every writer and reader of a row agrees. The rollout flag is read first,
 * in memory, so organizations without it pay no environment or organization read on the trigger and request-log
 * paths; the others a cached environment and organization read. A failed read rejects, so a caller never takes it for
 * "no words" and stores values unfiltered.
 */
@Injectable()
export class SensitiveFieldsReader {
  constructor(
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly organizationRepository: CommunityOrganizationRepository,
    private readonly environmentRepository: EnvironmentRepository,
    private readonly inMemoryLRUCacheService: InMemoryLRUCacheService
  ) {}

  /** The words, or undefined outside Production, with Filter off, for an empty list and in Community. */
  async getWords({ organizationId, environmentId }: SensitiveFieldsScope): Promise<string[] | undefined> {
    if (env.NOVU_ENTERPRISE !== 'true') {
      return undefined;
    }

    const isEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
      defaultValue: false,
      organization: { _id: organizationId },
    });

    if (!isEnabled) {
      return undefined;
    }

    const state = await getDataPrivacyState(
      {
        featureFlagsService: this.featureFlagsService,
        organizationRepository: this.organizationRepository,
        environmentRepository: this.environmentRepository,
        inMemoryLRUCacheService: this.inMemoryLRUCacheService,
      },
      { organizationId, environmentId }
    );
    if (!state.applies || !state.settings.filter.enabled || state.settings.sensitiveFields.length === 0) {
      return undefined;
    }

    return state.settings.sensitiveFields;
  }

  /** `getWords` as a matcher, or undefined when there are no words. */
  async getMatcher(scope: SensitiveFieldsScope): Promise<SensitiveFieldMatcher | undefined> {
    const words = await this.getWords(scope);

    return words ? createSensitiveFieldMatcher(words) : undefined;
  }
}
