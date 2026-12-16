import { Injectable } from '@nestjs/common';
import { FeatureFlagsService, getFilterSensitiveFields, InMemoryLRUCacheService } from '@novu/application-generic';
import { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import { createSensitiveFieldMatcher, SensitiveFieldMatcher, UserSessionData } from '@novu/shared';

type FilterScope = { organizationId: string; environmentId: string; userId?: string };

/**
 * The words Filter uses right now (`getFilterSensitiveFields`), as a matcher for the request logs the API writes and
 * reads: undefined outside Production, with Filter off, for an empty list and in Community. Organizations without
 * Data privacy pay no read; the others one cached read. A failed read rejects, so a caller never takes it for "no
 * words" and stores values unfiltered.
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

    return this.forEnvironment({
      organizationId: user.organizationId,
      environmentId: user.environmentId,
      userId: user._id,
    });
  }

  async forEnvironment(scope: FilterScope): Promise<SensitiveFieldMatcher | undefined> {
    const words = await getFilterSensitiveFields(
      {
        featureFlagsService: this.featureFlagsService,
        organizationRepository: this.organizationRepository,
        environmentRepository: this.environmentRepository,
        inMemoryLRUCacheService: this.inMemoryLRUCacheService,
      },
      scope
    );

    return words ? createSensitiveFieldMatcher(words) : undefined;
  }
}
