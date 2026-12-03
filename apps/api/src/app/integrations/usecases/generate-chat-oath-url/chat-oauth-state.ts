import { BadRequestException } from '@nestjs/common';
import { ChatProviderIdEnum } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';
import { ChatOAuthStateClaims, NovuTokens } from '../../../shared/services/novu-tokens.service';

export type OAuthMode = 'connect' | 'link_user';

export type ChatOAuthState = Omit<ChatOAuthStateClaims, 'iss'> & { environmentId: string };

const STATE_TTL_SECONDS = 5 * 60;
const CHAT_PROVIDER_IDS = new Set<string>(Object.values(ChatProviderIdEnum));

export function signChatOAuthState(novuTokens: NovuTokens, { environmentId, ...rest }: ChatOAuthState): string {
  return novuTokens.sign('chatOAuthState', { ...rest, iss: environmentId }, STATE_TTL_SECONDS).token;
}

export function verifyChatOAuthState(novuTokens: NovuTokens, state: string): ChatOAuthState {
  const verification = novuTokens.verify('chatOAuthState', state);
  if (!verification.ok || !isChatOAuthStateClaims(verification.claims)) {
    throw new BadRequestException('Invalid OAuth state parameter');
  }

  const { iss, iat: _iat, exp: _exp, ...rest } = verification.claims;

  return { ...rest, environmentId: iss };
}

function isChatOAuthStateClaims(claims: JwtPayload): claims is JwtPayload & ChatOAuthStateClaims {
  return (
    typeof claims.iss === 'string' &&
    typeof claims.organizationId === 'string' &&
    typeof claims.integrationIdentifier === 'string' &&
    CHAT_PROVIDER_IDS.has(claims.providerId)
  );
}
