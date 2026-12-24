import type { CommunityOrganizationRepository, EnvironmentRepository, OrganizationEntity } from '@novu/dal';
import { type DataPrivacySettings, EnvironmentTypeEnum, resolveDataPrivacySettings } from '@novu/shared';
import type { FeatureFlagsService } from '../feature-flags';
import { getCachedEnvironment, getCachedOrganization, InMemoryLRUCacheService } from '../in-memory-lru-cache';
import { checkDataPrivacyAccess, DataPrivacyAccessEnum } from './data-privacy-access';

type StateDependencies = {
  featureFlagsService: Pick<FeatureFlagsService, 'getFlag'>;
  organizationRepository: Pick<CommunityOrganizationRepository, 'findById'>;
  environmentRepository: EnvironmentRepository;
  inMemoryLRUCacheService: InMemoryLRUCacheService;
};

type StateContext = {
  organizationId: string;
  environmentId: string;
  /** The member asking, for the user-scoped RBAC flag; the organization alone when no member is asking. */
  userId?: string;
};

/** Whether the organization's Data privacy settings apply in an environment, and the settings when they do. */
export type DataPrivacyState = { applies: false; settings: null } | { applies: true; settings: DataPrivacySettings };

const NOT_APPLIED: DataPrivacyState = { applies: false, settings: null };

/**
 * Whether the Data privacy settings apply to a request or a trigger: only in a Production environment of an
 * organization that can use Data privacy (`checkDataPrivacyAccess`). The environment and the organization come from
 * the one-minute in-memory caches, and one organization read serves both the access check and the settings. Outside
 * Production nothing else is read.
 */
export async function getDataPrivacyState(
  { featureFlagsService, organizationRepository, environmentRepository, inMemoryLRUCacheService }: StateDependencies,
  { organizationId, environmentId, userId }: StateContext
): Promise<DataPrivacyState> {
  const environment = await getCachedEnvironment(inMemoryLRUCacheService, environmentRepository, {
    environmentId,
    organizationId,
  });

  if (environment?.type !== EnvironmentTypeEnum.PROD) {
    return NOT_APPLIED;
  }

  let organization: Promise<OrganizationEntity | null> | undefined;
  const findOrganization = () => {
    organization ??= getCachedOrganization(inMemoryLRUCacheService, organizationRepository, {
      organizationId,
      environmentId,
    });

    return organization;
  };

  const access = await checkDataPrivacyAccess(
    { featureFlagsService, organizationRepository: { findById: findOrganization } },
    { organizationId, userId }
  );

  if (access !== DataPrivacyAccessEnum.ENABLED) {
    return NOT_APPLIED;
  }

  return { applies: true, settings: resolveDataPrivacySettings((await findOrganization())?.dataPrivacySettings) };
}
