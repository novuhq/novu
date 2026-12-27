import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ProductionRoleService } from '@novu/application-generic';
import { BaseRepository, IntegrationRepository } from '@novu/dal';
import type { UserSessionData } from '@novu/shared';

type IntegrationRequest = {
  user: UserSessionData;
  params: { integrationId?: string };
  body?: { _environmentId?: unknown };
};

/**
 * Refuses a change to a Production integration from a member who is neither an Owner nor an Admin: an integration
 * decides which account Production messages go through, and whoever owns that account can read them.
 *
 * The integration's own environment counts, not the one the caller works in, because a request can name either. Put it
 * above `@RequireAuthentication()` when both are on the method: the lower one runs first, and this one reads the session.
 */
@Injectable()
export class IntegrationRoleGuard implements CanActivate {
  constructor(
    private readonly integrationRepository: IntegrationRepository,
    private readonly productionRole: ProductionRoleService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<IntegrationRequest>();

    if (this.productionRole.isUnrestricted(request.user)) {
      return true;
    }

    for (const environmentId of await this.getChangedEnvironments(request)) {
      if (await this.productionRole.isRestricted(request.user, environmentId)) {
        throw new ForbiddenException('Only Owners and Admins can change integrations in Production.');
      }
    }

    return true;
  }

  /** The integration's environment and the one it moves to; without an integration, where the caller creates one. */
  private async getChangedEnvironments({ user, params, body }: IntegrationRequest): Promise<string[]> {
    const named = body?._environmentId == null ? [] : [String(body._environmentId)];

    if (!params.integrationId) {
      return named.length > 0 ? named : [user.environmentId];
    }

    // One that doesn't exist is left to the route, which answers 404.
    const integration = BaseRepository.isInternalId(params.integrationId)
      ? await this.integrationRepository.findOne(
          { _id: params.integrationId, _organizationId: user.organizationId },
          '_environmentId'
        )
      : null;

    return integration ? [String(integration._environmentId), ...named] : named;
  }
}
