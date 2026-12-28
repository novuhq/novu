import { Injectable } from '@nestjs/common';
import { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  EnvironmentTypeEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  MemberRoleEnum,
  type UserSessionData,
} from '@novu/shared';
import { actsAsEnvironment, isDevelopment } from '../guards/environment-access';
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

  /** Whether the caller is free in every environment, answered from the session alone. Roles are Enterprise only. */
  isUnrestricted(user: UserSessionData): boolean {
    return process.env.NOVU_ENTERPRISE !== 'true' || actsAsEnvironment(user) || isOwnerOrAdmin(user);
  }

  /**
   * True for a member who is neither an Owner nor an Admin, in Production, where roles are on. Pass the environment
   * when the request changes something in another one than the caller's.
   */
  async isRestricted(user: UserSessionData, environmentId = user.environmentId): Promise<boolean> {
    // First, because triggers ask too, and this reads nothing.
    if (this.isUnrestricted(user)) {
      return false;
    }

    const target = { environmentId, organizationId: user.organizationId };

    return !(await isDevelopment(this.environmentRepository, target)) && (await this.isRbacEnabled(user));
  }

  /** `isRestricted` for a list that spans environments, with one read for all of them. */
  async getRestrictedEnvironments(user: UserSessionData): Promise<(environmentId: string) => boolean> {
    if (this.isUnrestricted(user) || !(await this.isRbacEnabled(user))) {
      return () => false;
    }

    const environments = await this.environmentRepository.find({ _organizationId: user.organizationId }, 'type name');
    const development = new Set(
      environments.filter(({ type }) => type === EnvironmentTypeEnum.DEV).map(({ _id }) => String(_id))
    );

    return (environmentId) => !development.has(String(environmentId));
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
