import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { UserSessionData } from '@novu/shared';
import { ProductionRoleService } from '../services/production-role.service';

/**
 * Refuses a bridge URL in Production from a member who is neither an Owner nor an Admin, because Novu sends that URL
 * customer details, or a request signed with the environment's secret key that the customer's real bridge would trust.
 * It decides only that: sign-in and permissions are checked before it, and the URL itself after.
 *
 * It guards routes, not use cases, because the Vercel integration syncs through the same use case with no caller. Use
 * it on methods: it reads the session, so it has to run after the controller's `@RequireAuthentication()`.
 */
@Injectable()
export class BridgeUrlRoleGuard implements CanActivate {
  constructor(private readonly productionRole: ProductionRoleService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user, body } = context.switchToHttp().getRequest<{ user: UserSessionData; body?: unknown }>();

    if (setsBridgeUrl(body) && (await this.productionRole.isRestricted(user))) {
      throw new ForbiddenException('Only Owners and Admins can set a bridge URL in Production.');
    }

    return true;
  }
}

/** `null` clears a saved URL, so it counts; an empty string never saves one. A bulk trigger holds one per event. */
function setsBridgeUrl(body: unknown): boolean {
  const { bridgeUrl, events } = (body ?? {}) as { bridgeUrl?: unknown; events?: unknown };
  const urls = [bridgeUrl, ...(Array.isArray(events) ? events.map((event) => event?.bridgeUrl) : [])];

  return urls.some((url) => url !== undefined && url !== '');
}
