import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  MemberRoleEnum,
  type UserSessionData,
} from '@novu/shared';
import { FeatureFlagsService } from '../services/feature-flags';
import { actsAsEnvironment, isInDevelopment } from './environment-access';

const ROLES_SETTING_BRIDGE_URL: readonly MemberRoleEnum[] = [MemberRoleEnum.OWNER, MemberRoleEnum.ADMIN];

/**
 * Refuses a bridge URL in Production from a member who is neither an Owner nor an Admin, because Novu sends customer
 * details to that URL. It decides only that: sign-in and permissions are checked before it, and the URL itself after.
 *
 * It guards routes, not use cases, because the Vercel integration syncs through the same use case with no caller. Use
 * it on methods: it reads the session, so it has to run after the controller's `@RequireAuthentication()`.
 */
@Injectable()
export class BridgeUrlRoleGuard implements CanActivate {
  constructor(
    private readonly environmentRepository: EnvironmentRepository,
    private readonly organizationRepository: CommunityOrganizationRepository,
    private readonly featureFlagsService: FeatureFlagsService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user, body } = context.switchToHttp().getRequest<{ user: UserSessionData; body?: unknown }>();

    // Answered without reading anything, because triggers are the hot path. Roles are Enterprise only.
    if (
      process.env.NOVU_ENTERPRISE !== 'true' ||
      !setsBridgeUrl(body) ||
      actsAsEnvironment(user) ||
      isOwnerOrAdmin(user)
    ) {
      return true;
    }

    if ((await isInDevelopment(this.environmentRepository, user)) || !(await this.isRbacEnabled(user))) {
      return true;
    }

    throw new ForbiddenException('Only Owners and Admins can set a bridge URL in Production.');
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
  return Boolean(roles?.some((role) => ROLES_SETTING_BRIDGE_URL.includes(role)));
}

/** `null` clears a saved URL, so it counts; an empty string never saves one. A bulk trigger holds one per event. */
function setsBridgeUrl(body: unknown): boolean {
  const { bridgeUrl, events } = (body ?? {}) as { bridgeUrl?: unknown; events?: unknown };
  const urls = [bridgeUrl, ...(Array.isArray(events) ? events.map((event) => event?.bridgeUrl) : [])];

  return urls.some((url) => url !== undefined && url !== '');
}
