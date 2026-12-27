import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ProductionRoleService } from '@novu/application-generic';
import { IntegrationRepository } from '@novu/dal';
import type { UserSessionData } from '@novu/shared';

const NAMES_ENVIRONMENT_METADATA_KEY = 'integration_role_names_environment';

type IntegrationRequest = {
  user: UserSessionData;
  params: { integrationId?: string };
  body?: { _environmentId?: unknown };
};

/**
 * Refuses a change to a Production integration from a member who is neither an Owner nor an Admin: an integration
 * decides which account Production messages go through, and whoever owns that account can read them.
 *
 * It checks every environment the route changes: the integration's own, not the one the caller works in, and the one
 * in the body only where the route acts on it.
 */
@Injectable()
export class IntegrationRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly integrationRepository: IntegrationRepository,
    private readonly productionRole: ProductionRoleService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<IntegrationRequest>();

    if (this.productionRole.isUnrestricted(request.user)) {
      return true;
    }

    const namesEnvironment = this.reflector.get<boolean>(NAMES_ENVIRONMENT_METADATA_KEY, context.getHandler());

    for (const environmentId of await this.getChangedEnvironments(request, namesEnvironment)) {
      if (await this.productionRole.isRestricted(request.user, environmentId)) {
        throw new ForbiddenException('Only Owners and Admins can change integrations in Production.');
      }
    }

    return true;
  }

  private async getChangedEnvironments(
    { user, params, body }: IntegrationRequest,
    namesEnvironment: boolean
  ): Promise<string[]> {
    const named = namesEnvironment && body?._environmentId != null ? [String(body._environmentId)] : [];

    if (!params.integrationId) {
      return named.length > 0 ? named : [user.environmentId];
    }

    const integration = await this.findIntegration(params.integrationId, user.organizationId);

    // One that doesn't exist, or an ID that isn't one, is left to the route, which answers 404 or 422.
    return integration ? [String(integration._environmentId), ...named] : named;
  }

  /** The same lookup as the routes', so an ID they accept in another spelling is found here too. */
  private async findIntegration(_id: string, _organizationId: string) {
    try {
      return await this.integrationRepository.findOne({ _id, _organizationId }, '_environmentId');
    } catch (error) {
      if (error instanceof Error && error.name === 'CastError') {
        return null;
      }

      throw error;
    }
  }
}

type RestrictProductionIntegrationsOptions = {
  /** The route acts on the `_environmentId` in the body: it creates the integration there, or moves it there. */
  namesEnvironment?: boolean;
};

/**
 * Lets only Owners, Admins and API keys change a Production integration, see `IntegrationRoleGuard`. Put it above
 * `@RequireAuthentication()` when both are on the method: the lower one runs first, and this one reads the session.
 */
export function RestrictProductionIntegrations({
  namesEnvironment = false,
}: RestrictProductionIntegrationsOptions = {}) {
  return applyDecorators(
    SetMetadata(NAMES_ENVIRONMENT_METADATA_KEY, namesEnvironment),
    UseGuards(IntegrationRoleGuard)
  );
}
