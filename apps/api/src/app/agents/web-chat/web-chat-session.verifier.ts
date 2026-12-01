import { Injectable } from '@nestjs/common';
import { SubscriberTokensRequirement } from '@novu/application-generic';
import type { WebChatSession } from '@novu/chat-adapter-web-chat';
import { type ISubscriberJwt, SubscriberSessionAuthMethodEnum } from '@novu/shared';
import jwt from 'jsonwebtoken';
import { AuthService } from '../../auth/services/auth.service';
import { subscriberTokenRequiredForBearer } from '../../shared/utils/subscriber-token-required.error';

/** Inbox subscriber JWT verification for web-chat POST ingress. */
@Injectable()
export class WebChatSessionVerifier {
  constructor(
    private readonly authService: AuthService,
    private readonly subscriberTokensRequirement: SubscriberTokensRequirement
  ) {}

  /**
   * The adapter's check behind `POST /v1/web-chat/conversations`: the session must belong to the environment and
   * organization of the published agent the controller resolved. A refusal thrown by `verifySession` becomes a 401.
   */
  async verifySessionIn(
    request: Request,
    scope: { environmentId: string; organizationId: string }
  ): Promise<WebChatSession | null> {
    const session = await this.verifySession(request);
    if (session?.environmentId !== scope.environmentId || session.organizationId !== scope.organizationId) {
      return null;
    }

    return session;
  }

  /**
   * Any valid session; the caller binds it to the session's own environment.
   * Throws `subscriber_token_required` (401) for a session without a token while the environment requires one.
   */
  async verifySession(request: Request): Promise<WebChatSession | null> {
    const payload = this.decode(request);
    if (!payload) {
      return null;
    }

    const subscriber = await this.authService.validateSubscriber(payload);
    if (!subscriber) {
      return null;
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

    return {
      subscriberId: subscriber.subscriberId,
      environmentId: subscriber._environmentId,
      organizationId: subscriber._organizationId,
      contextKeys: Array.isArray(payload.contextKeys) ? payload.contextKeys : [],
      isTokenSession: payload.authMethod === SubscriberSessionAuthMethodEnum.TOKEN,
    };
  }

  private decode(request: Request): ISubscriberJwt | null {
    const header = request.headers.get('authorization');
    if (!header?.toLowerCase().startsWith('bearer ')) {
      return null;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token || !process.env.JWT_SECRET) {
      return null;
    }

    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET) as ISubscriberJwt;

      return payload.aud === 'widget_user' ? payload : null;
    } catch {
      return null;
    }
  }
}
