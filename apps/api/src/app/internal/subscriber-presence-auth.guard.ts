import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { env } from '../../config/env';
import { getRequestHeaderValue } from '../shared/helpers/get-request-header-value';
import { areSecretsEqual } from '../shared/helpers/timing-safe-equal';
import { SubscriberSessionVerifier } from '../shared/services/subscriber-session-verifier.service';
import { SUBSCRIBER_JWT_STATELESS_STRATEGY, toStatelessSubscriberSession } from './subscriber-jwt-stateless.strategy';

export const INTERNAL_SERVICES_KEY_HEADER = 'x-novu-internal-key';

/**
 * Presence reports name the subscriber with its session JWT. A socket server holding the internal services key may
 * send a session that already expired: it closes sockets at expiry and reports them offline afterwards. Everyone
 * else needs a session that is still valid.
 */
@Injectable()
export class SubscriberPresenceAuthGuard extends AuthGuard(SUBSCRIBER_JWT_STATELESS_STRATEGY) {
  constructor(private readonly sessionVerifier: SubscriberSessionVerifier) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();

    if (!carriesInternalServicesKey(request.headers)) {
      return super.canActivate(context);
    }

    return this.authenticateInternalCaller(request);
  }

  private async authenticateInternalCaller(request: Request): Promise<boolean> {
    const [scheme, token] = (getRequestHeaderValue(request.headers.authorization) ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException();
    }

    request.user = toStatelessSubscriberSession(await this.sessionVerifier.verify(token, { ignoreExpiration: true }));

    return true;
  }
}

function carriesInternalServicesKey(headers: Record<string, string | string[] | undefined>): boolean {
  return areSecretsEqual(env.INTERNAL_SERVICES_API_KEY, getRequestHeaderValue(headers[INTERNAL_SERVICES_KEY_HEADER]));
}
