import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { SubscriberTokensRequirement } from '@novu/application-generic';
import { ApiAuthSchemeEnum, SubscriberSessionAuthMethodEnum } from '@novu/shared';
import { SubscriberSession } from '../../../shared/framework/user.decorator';
import { SubscriberTokenScopeEnum } from '../../../shared/services/novu-tokens.service';
import { SubscriberSessionVerifier } from '../../../shared/services/subscriber-session-verifier.service';
import { subscriberTokenRequiredForBearer } from '../../../shared/utils/subscriber-token-required.error';
import { AuthService } from '../auth.service';
import { BearerTokenStrategy } from './bearer-token.strategy';

@Injectable()
export class JwtSubscriberStrategy extends PassportStrategy(BearerTokenStrategy, 'subscriberJwt') {
  constructor(
    private readonly authService: AuthService,
    private readonly subscriberTokensRequirement: SubscriberTokensRequirement,
    private readonly sessionVerifier: SubscriberSessionVerifier
  ) {
    super();
  }

  async validate(token: string): Promise<SubscriberSession> {
    const payload = await this.sessionVerifier.verify(token);
    if (!payload) {
      throw new UnauthorizedException();
    }

    const subscriber = await this.authService.validateSubscriber(payload);

    if (!subscriber) {
      throw new UnauthorizedException();
    }

    if (
      await this.subscriberTokensRequirement.refusesSession({
        authMethod: payload.authMethod,
        organizationId: subscriber._organizationId,
        environmentId: subscriber._environmentId,
      })
    ) {
      throw subscriberTokenRequiredForBearer();
    }

    /*
     * TODO: Create a unified session interface for both users and subscribers to eliminate property naming inconsistencies (e.g., _environmentId vs environmentId)
     * for user we have UserSessionData, we need to create SubscriberSessionData
     */
    return {
      ...subscriber,
      organizationId: subscriber._organizationId,
      environmentId: subscriber._environmentId,
      contextKeys: payload.contextKeys,
      scheme: ApiAuthSchemeEnum.BEARER,
      authMethod: payload.authMethod,
      scope:
        payload.authMethod === SubscriberSessionAuthMethodEnum.TOKEN
          ? (payload.scope as SubscriberTokenScopeEnum[] | undefined)
          : undefined,
    };
  }
}
