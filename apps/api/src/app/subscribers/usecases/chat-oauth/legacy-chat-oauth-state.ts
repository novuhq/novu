import { BadRequestException } from '@nestjs/common';
import { ChatProviderIdEnum } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';
import { LegacyChatOAuthStateClaims, NovuTokens } from '../../../shared/services/novu-tokens.service';

export type LegacyChatOauthState = Omit<LegacyChatOAuthStateClaims, 'iss'> & { environmentId: string };

/**
 * Generous compared to the 5 minutes used by `POST /v1/integrations/chat/oauth`:
 * the legacy flow routinely includes a full provider sign-in and workspace
 * picker in the same hop, and expiring mid-install would be a regression.
 */
const STATE_TTL_SECONDS = 15 * 60;
const CHAT_PROVIDER_IDS = new Set<string>(Object.values(ChatProviderIdEnum));

export function signLegacyChatOauthState(novuTokens: NovuTokens, { environmentId, ...rest }: LegacyChatOauthState) {
  return novuTokens.sign('legacyChatOAuthState', { ...rest, iss: environmentId }, STATE_TTL_SECONDS).token;
}

export function verifyLegacyChatOauthState(novuTokens: NovuTokens, state: string): LegacyChatOauthState {
  const verification = novuTokens.verify('legacyChatOAuthState', state);
  if (verification.ok === false && verification.reason === 'expired') {
    throw new BadRequestException('OAuth state expired, please restart the authorization flow');
  }
  if (!verification.ok || !isLegacyChatOauthClaims(verification.claims)) {
    throw new BadRequestException('Invalid OAuth state parameter');
  }

  const { iss, subscriberId, providerId, integrationIdentifier, subscriberVerified } = verification.claims;

  return { environmentId: iss, subscriberId, providerId, integrationIdentifier, subscriberVerified };
}

function isLegacyChatOauthClaims(claims: JwtPayload): claims is JwtPayload & LegacyChatOAuthStateClaims {
  return (
    typeof claims.iss === 'string' &&
    typeof claims.subscriberId === 'string' &&
    CHAT_PROVIDER_IDS.has(claims.providerId) &&
    (claims.integrationIdentifier === undefined || typeof claims.integrationIdentifier === 'string') &&
    typeof claims.subscriberVerified === 'boolean'
  );
}
