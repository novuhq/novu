import { Injectable } from '@nestjs/common';
import { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  MemberRoleEnum,
  type UserSessionData,
} from '@novu/shared';
import { actsAsEnvironment, isInDevelopment } from '../guards/environment-access';
import { FeatureFlagsService } from './feature-flags';

const ROLES_IN_CHARGE_OF_PRODUCTION: readonly MemberRoleEnum[] = [MemberRoleEnum.OWNER, MemberRoleEnum.ADMIN];

/** Whether a caller may do what only Owners, Admins and API keys do in Production. */
@Injectable()
export class ProductionRoleService {
  constructor(
    private readonly environmentRepository: EnvironmentRepository,
    private readonly organizationRepository: CommunityOrganizationRepository,
    private readonly featureFlagsService: FeatureFlagsService
  ) {}

  /** True for a member who is neither an Owner nor an Admin, in Production, where roles are on. */
  async isRestricted(user: UserSessionData): Promise<boolean> {
    // Answered without reading anything, because triggers ask too. Roles are Enterprise only.
    if (process.env.NOVU_ENTERPRISE !== 'true' || actsAsEnvironment(user) || isOwnerOrAdmin(user)) {
      return false;
    }

    return !(await isInDevelopment(this.environmentRepository, user)) && (await this.isRbacEnabled(user));
  }

  /** The same answer as Enterprise's permissions guard. Where it is off, every member may do everything. */
  private async isRbacEnabled(user: UserSessionData): Promise<boolean> {
    const isFlagOn = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_RBAC_ENABLED,
      defaultValue: false,
      organization: { _id: user.organizationId },
      user: { _id: user._id },
    });

    // Self-hosted Enterprise has no plans.
    if (!isFlagOn || process.env.IS_SELF_HOSTED === 'true') {
      return isFlagOn;
    }

    const organization = await this.organizationRepository.findById(user.organizationId, 'apiServiceLevel');

    return getFeatureForTierAsBoolean(
      FeatureNameEnum.ACCOUNT_ROLE_BASED_ACCESS_CONTROL_BOOLEAN,
      organization?.apiServiceLevel || ApiServiceLevelEnum.FREE
    );
  }
}

function isOwnerOrAdmin({ roles }: UserSessionData): boolean {
  return Boolean(roles?.some((role) => ROLES_IN_CHARGE_OF_PRODUCTION.includes(role)));
}
