import { JwtPayload } from 'jsonwebtoken';
import { CHAT_PROVIDER_IDS } from '../../../integrations/usecases/generate-chat-oath-url/chat-oauth-state';
import { LegacyChatOAuthStateClaims, NovuTokens } from '../../../shared/services/novu-tokens.service';
import { OAuthState, readOAuthState, signOAuthState } from '../../../shared/services/oauth-state-token';

export type LegacyChatOauthState = OAuthState<'legacyChatOAuthState'>;

export function signLegacyChatOauthState(novuTokens: NovuTokens, state: LegacyChatOauthState): string {
  return signOAuthState(novuTokens, 'legacyChatOAuthState', state);
}

export function verifyLegacyChatOauthState(novuTokens: NovuTokens, state: string): LegacyChatOauthState {
  return readOAuthState(novuTokens, 'legacyChatOAuthState', state, {
    isClaims: isLegacyChatOauthClaims,
    invalidMessage: 'Invalid OAuth state parameter',
    expiredMessage: 'OAuth state expired, please restart the authorization flow',
  });
}

function isLegacyChatOauthClaims(claims: JwtPayload): claims is JwtPayload & LegacyChatOAuthStateClaims {
  return (
    typeof claims.subscriberId === 'string' &&
    CHAT_PROVIDER_IDS.has(claims.providerId) &&
    (claims.integrationIdentifier === undefined || typeof claims.integrationIdentifier === 'string') &&
    typeof claims.subscriberVerified === 'boolean'
  );
}
