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
import { BaseRepository, EnvironmentRepository } from '@novu/dal';
import { ApiAuthSchemeEnum, EnvironmentTypeEnum, type UserSessionData } from '@novu/shared';
import { parseSlugId } from '../pipes/parse-slug-id';

const EXCEPT_FIELDS_METADATA_KEY = 'api_key_outside_development_except_fields';

/** Schemes that act as an environment, not as a member: they may write directly to the environment they belong to. */
const ENVIRONMENT_CREDENTIAL_SCHEMES = new Set<string>([ApiAuthSchemeEnum.API_KEY, ApiAuthSchemeEnum.KEYLESS]);

type ApiKeyOutsideDevelopmentOptions = {
  /** Body fields a member may still change in any environment, when the request changes nothing else. */
  exceptFields?: string[];
};

/**
 * Members (dashboard sessions, OAuth such as MCP, and Copilot's internal token) change published resources in a
 * development environment and publish them from there. Only an API key writes directly to any other environment.
 *
 * It guards routes, not use cases, because publishing runs the same use cases against the target environment. Use it on
 * methods: it reads the session, so it has to run after the controller's `@RequireAuthentication()`.
 */
@Injectable()
export class ApiKeyOutsideDevelopmentGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly environmentRepository: EnvironmentRepository
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ user: UserSessionData; body?: unknown }>();
    const { user } = request;

    if (ENVIRONMENT_CREDENTIAL_SCHEMES.has(user.scheme)) {
      return true;
    }

    const exceptFields = this.reflector.get<string[]>(EXCEPT_FIELDS_METADATA_KEY, context.getHandler()) ?? [];
    if (changesOnly(request.body, exceptFields)) {
      return true;
    }

    if (await this.isDevelopment(user)) {
      return true;
    }

    throw new ForbiddenException(
      'This change can only be made in a development environment. Make it there and publish it, ' +
        'or use the API key of the target environment.'
    );
  }

  private async isDevelopment(user: UserSessionData): Promise<boolean> {
    // The dashboard can send the environment as a slug.
    const environmentId = parseSlugId(user.environmentId);
    if (!BaseRepository.isInternalId(environmentId)) {
      return false;
    }

    // Environments saved before `type` existed get theirs from `name`, so both are read.
    const environment = await this.environmentRepository.findOne(
      { _id: environmentId, _organizationId: user.organizationId },
      'type name'
    );

    return environment?.type === EnvironmentTypeEnum.DEV;
  }
}

function changesOnly(body: unknown, fields: string[]): boolean {
  const changed = Object.keys(body ?? {});

  return changed.length > 0 && changed.every((field) => fields.includes(field));
}

/** Rejects a member's write outside a development environment, see `ApiKeyOutsideDevelopmentGuard`. */
export function RequireApiKeyOutsideDevelopment({ exceptFields = [] }: ApiKeyOutsideDevelopmentOptions = {}) {
  return applyDecorators(
    SetMetadata(EXCEPT_FIELDS_METADATA_KEY, exceptFields),
    UseGuards(ApiKeyOutsideDevelopmentGuard)
  );
}
