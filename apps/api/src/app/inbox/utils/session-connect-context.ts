import { ContextPayload, SubscriberSessionAuthMethodEnum } from '@novu/shared';
import { SubscriberSession } from '../../shared/framework/user.decorator';

/**
 * Only a subscriber token proves its context was minted by the customer's backend. Other
 * inbox sessions may carry a context the in-app integration never checked (HMAC off), so
 * their context keys are not trusted: an HMAC chat integration still requires a context
 * hash that signs exactly the session's context.
 */
export function sessionConnectContext(
  session: SubscriberSession,
  body: { context?: ContextPayload; contextHash?: string }
) {
  if (session.authMethod === SubscriberSessionAuthMethodEnum.TOKEN) {
    return { contextKeys: session.contextKeys, isContextValidated: true };
  }

  return {
    context: body.context,
    contextKeys: session.contextKeys,
    contextHash: body.contextHash,
    isContextValidated: false,
  };
}
