import { ChatProviderIdEnum, ConnectionMode, ContextPayload, EnvironmentId, SubscriberId } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { OAuthState, readOAuthState, signOAuthState } from '../../../shared/services/oauth-state-token';

export type ChatOAuthStateClaims = {
  iss: EnvironmentId;
  organizationId: string;
  integrationIdentifier: string;
  providerId: ChatProviderIdEnum;
  identifier?: string;
  subscriberId?: SubscriberId;
  context?: ContextPayload;
  contextKeys?: string[];
  mode?: 'connect' | 'link_user';
  connectionMode?: ConnectionMode;
  autoLinkUser?: boolean;
  canManageSharedConnections?: boolean;
};

declare module '../../../shared/services/novu-tokens.service' {
  interface TokenClaims {
    chatOAuthState: ChatOAuthStateClaims;
  }
}

export type OAuthMode = NonNullable<ChatOAuthStateClaims['mode']>;

export type ChatOAuthState = OAuthState<'chatOAuthState'>;

export const CHAT_PROVIDER_IDS: ReadonlySet<string> = new Set(Object.values(ChatProviderIdEnum));

export function signChatOAuthState(novuTokens: NovuTokens, state: ChatOAuthState): string {
  return signOAuthState(novuTokens, 'chatOAuthState', state);
}

export function verifyChatOAuthState(novuTokens: NovuTokens, state: string): ChatOAuthState {
  return readOAuthState(novuTokens, 'chatOAuthState', state, {
    isClaims: isChatOAuthStateClaims,
    invalidMessage: 'Invalid OAuth state parameter',
  });
}

function isChatOAuthStateClaims(claims: JwtPayload): claims is JwtPayload & ChatOAuthStateClaims {
  return (
    typeof claims.organizationId === 'string' &&
    typeof claims.integrationIdentifier === 'string' &&
    CHAT_PROVIDER_IDS.has(claims.providerId)
  );
}
