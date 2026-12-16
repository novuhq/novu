import { Injectable } from '@nestjs/common';
import { FeatureFlagsService, getFilterSensitiveFields, InMemoryLRUCacheService } from '@novu/application-generic';
import { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import { createSensitiveFieldMatcher, SensitiveFieldMatcher, UserSessionData } from '@novu/shared';

/**
 * The words Filter uses right now (`getFilterSensitiveFields`), as a matcher for the request logs and request traces
 * the API writes and reads: undefined outside Production, with Filter off, for an empty list and in Community.
 * Organizations without Data privacy pay only an in-memory flag check; the others a cached environment and
 * organization read. Read for the organization, never a member: storing values filtered is the organization's policy,
 * so a write and a read of the same row always agree. A failed read rejects, so a caller never takes it for "no words"
 * and stores values unfiltered.
 */
@Injectable()
export class RequestLogSensitiveFields {
  constructor(
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly organizationRepository: CommunityOrganizationRepository,
    private readonly environmentRepository: EnvironmentRepository,
    private readonly inMemoryLRUCacheService: InMemoryLRUCacheService
  ) {}

  /** For the request a session made; undefined without a session. */
  async forSession(user: UserSessionData | null | undefined): Promise<SensitiveFieldMatcher | undefined> {
    if (!user?.organizationId || !user.environmentId) {
      return undefined;
    }

    return this.forEnvironment({ organizationId: user.organizationId, environmentId: user.environmentId });
  }

  async forEnvironment({
    organizationId,
    environmentId,
  }: Pick<Parameters<typeof getFilterSensitiveFields>[1], 'organizationId' | 'environmentId'>): Promise<
    SensitiveFieldMatcher | undefined
  > {
    const words = await getFilterSensitiveFields(
      {
        featureFlagsService: this.featureFlagsService,
        organizationRepository: this.organizationRepository,
        environmentRepository: this.environmentRepository,
        inMemoryLRUCacheService: this.inMemoryLRUCacheService,
      },
      { organizationId, environmentId }
    );

    return words ? createSensitiveFieldMatcher(words) : undefined;
  }
}
