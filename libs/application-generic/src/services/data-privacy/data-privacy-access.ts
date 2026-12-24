import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import type { CommunityOrganizationRepository } from '@novu/dal';
import { ApiServiceLevelEnum, FeatureFlagsKeysEnum, FeatureNameEnum, getFeatureForTierAsBoolean } from '@novu/shared';
import { env } from '../../config/env';
import type { FeatureFlagsService } from '../feature-flags';

/** Why an organization can or can't use Data privacy. `ENABLED` is the only state in which its settings apply. */
export enum DataPrivacyAccessEnum {
  ENABLED = 'enabled',
  /** Enterprise isn't loaded. */
  COMMUNITY = 'community',
  /** The `IS_DATA_PRIVACY_ENABLED` flag is off for the organization. */
  TURNED_OFF = 'turned_off',
  /** On Cloud, the organization's plan doesn't include Data privacy. */
  NOT_IN_PLAN = 'not_in_plan',
  /** RBAC is off, so every member holds every permission and Hide would hide from nobody. */
  RBAC_OFF = 'rbac_off',
}

type AccessDependencies = {
  featureFlagsService: Pick<FeatureFlagsService, 'getFlag'>;
  organizationRepository: Pick<CommunityOrganizationRepository, 'findById'>;
};

type AccessContext = {
  organizationId: string;
  /** The member asking, for the user-scoped RBAC flag; the organization alone when no member is asking. */
  userId?: string;
};

/**
 * Whether an organization can use Data privacy: Enterprise loaded, the rollout flag, on Cloud a plan that includes it,
 * and RBAC on. RBAC follows the permissions guard: the `IS_RBAC_ENABLED` flag plus a plan with RBAC, or the flag alone
 * on self-hosted Enterprise, which has no plans. The settings and everything that applies them use this one answer.
 */
export async function checkDataPrivacyAccess(
  { featureFlagsService, organizationRepository }: AccessDependencies,
  { organizationId, userId }: AccessContext
): Promise<DataPrivacyAccessEnum> {
  if (env.NOVU_ENTERPRISE !== 'true') {
    return DataPrivacyAccessEnum.COMMUNITY;
  }

  const [isEnabled, isRbacFlagOn] = await Promise.all([
    featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
      defaultValue: false,
      organization: { _id: organizationId },
    }),
    featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_RBAC_ENABLED,
      defaultValue: false,
      organization: { _id: organizationId },
      ...(userId && { user: { _id: userId } }),
    }),
  ]);

  if (!isEnabled) {
    return DataPrivacyAccessEnum.TURNED_OFF;
  }

  if (env.IS_SELF_HOSTED) {
    return isRbacFlagOn ? DataPrivacyAccessEnum.ENABLED : DataPrivacyAccessEnum.RBAC_OFF;
  }

  const organization = await organizationRepository.findById(organizationId, 'apiServiceLevel');
  const apiServiceLevel = organization?.apiServiceLevel || ApiServiceLevelEnum.FREE;

  if (!getFeatureForTierAsBoolean(FeatureNameEnum.COMPLIANCE_DATA_PRIVACY_BOOLEAN, apiServiceLevel)) {
    return DataPrivacyAccessEnum.NOT_IN_PLAN;
  }

  const isRbacInPlan = getFeatureForTierAsBoolean(
    FeatureNameEnum.ACCOUNT_ROLE_BASED_ACCESS_CONTROL_BOOLEAN,
    apiServiceLevel
  );

  return isRbacFlagOn && isRbacInPlan ? DataPrivacyAccessEnum.ENABLED : DataPrivacyAccessEnum.RBAC_OFF;
}

/**
 * Throws unless the organization can use Data privacy: 402 when its plan lacks it, 403 when RBAC is off, 403 when it's
 * not enabled. For the routes that read or change the settings; code that only applies them reads
 * `checkDataPrivacyAccess` and treats anything but `ENABLED` as off.
 */
export async function assertDataPrivacyEnabled(
  dependencies: AccessDependencies,
  context: AccessContext
): Promise<void> {
  const access = await checkDataPrivacyAccess(dependencies, context);

  switch (access) {
    case DataPrivacyAccessEnum.ENABLED:
      return;
    case DataPrivacyAccessEnum.NOT_IN_PLAN:
      throw new HttpException('Data privacy is part of the Enterprise plan.', HttpStatus.PAYMENT_REQUIRED);
    case DataPrivacyAccessEnum.RBAC_OFF:
      throw new ForbiddenException('Data privacy needs role-based access control.');
    case DataPrivacyAccessEnum.COMMUNITY:
    case DataPrivacyAccessEnum.TURNED_OFF:
      throw new ForbiddenException('Data privacy is not enabled for this organization.');
    default: {
      const unhandled: never = access;
      throw new Error(`Unhandled Data privacy access: ${unhandled}`);
    }
  }
}
