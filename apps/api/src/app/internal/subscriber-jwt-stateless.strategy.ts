import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { VerifiedSubscriberSession } from '@novu/application-generic';
import { BearerTokenStrategy } from '../auth/services/passport/bearer-token.strategy';
import { SubscriberSessionVerifier } from '../shared/services/subscriber-session-verifier.service';

export const SUBSCRIBER_JWT_STATELESS_STRATEGY = 'subscriberJwtStateless';

export interface StatelessSubscriberSession {
  subscriberId: string;
  _environmentId: string;
  _organizationId: string;
}

/**
 * Verifies the subscriber session's signature, expiry and audience without loading the subscriber.
 * Use only on endpoints whose writes are already scoped by the token's subscriberId and environmentId,
 * so a token for a deleted subscriber matches nothing instead of needing a lookup to reject it.
 */
@Injectable()
export class SubscriberJwtStatelessStrategy extends PassportStrategy(
  BearerTokenStrategy,
  SUBSCRIBER_JWT_STATELESS_STRATEGY
) {
  constructor(private readonly sessionVerifier: SubscriberSessionVerifier) {
    super();
  }

  async validate(token: string): Promise<StatelessSubscriberSession> {
    return toStatelessSubscriberSession(await this.sessionVerifier.verify(token));
  }
}

export function toStatelessSubscriberSession(
  payload: VerifiedSubscriberSession | undefined
): StatelessSubscriberSession {
  if (!payload?.subscriberId || !payload.environmentId) {
    throw new UnauthorizedException();
  }

  return {
    subscriberId: payload.subscriberId,
    _environmentId: payload.environmentId,
    _organizationId: payload.organizationId,
  };
}
