import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { SubscriberTokensRequirement } from '@novu/application-generic';
import { ApiAuthSchemeEnum, ISubscriberJwt, SubscriberSessionAuthMethodEnum } from '@novu/shared';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { SubscriberSession } from '../../../shared/framework/user.decorator';
import { SubscriberTokenScopeEnum } from '../../../shared/services/novu-tokens.service';
import { subscriberTokenRequiredError } from '../../../shared/utils/subscriber-token-required.error';
import { AuthService } from '../auth.service';

@Injectable()
export class JwtSubscriberStrategy extends PassportStrategy(Strategy, 'subscriberJwt') {
  constructor(
    private readonly authService: AuthService,
    private readonly subscriberTokensRequirement: SubscriberTokensRequirement
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: process.env.JWT_SECRET,
    });
  }

  async validate(payload: ISubscriberJwt): Promise<SubscriberSession> {
    const subscriber = await this.authService.validateSubscriber(payload);

    if (!subscriber) {
      throw new UnauthorizedException();
    }

    if (payload.aud !== 'widget_user') {
      throw new UnauthorizedException();
    }

    if (
      payload.authMethod !== SubscriberSessionAuthMethodEnum.TOKEN &&
      (await this.subscriberTokensRequirement.isRequired({
        organizationId: subscriber._organizationId,
        environmentId: subscriber._environmentId,
      }))
    ) {
      throw subscriberTokenRequiredError(401);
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
