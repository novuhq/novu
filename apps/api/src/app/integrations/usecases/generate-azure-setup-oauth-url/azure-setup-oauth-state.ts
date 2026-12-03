import { EnvironmentId } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { OAuthState, readOAuthState, signOAuthState } from '../../../shared/services/oauth-state-token';

export type AzureSetupOAuthStateClaims = {
  iss: EnvironmentId;
  organizationId: string;
  integrationId: string;
  userId: string;
};

declare module '../../../shared/services/novu-tokens.service' {
  interface TokenClaims {
    azureSetupOAuthState: AzureSetupOAuthStateClaims;
  }
}

export type AzureSetupState = OAuthState<'azureSetupOAuthState'>;

export function signAzureSetupState(novuTokens: NovuTokens, state: AzureSetupState): string {
  return signOAuthState(novuTokens, 'azureSetupOAuthState', state);
}

export function verifyAzureSetupState(novuTokens: NovuTokens, state: string): AzureSetupState {
  return readOAuthState(novuTokens, 'azureSetupOAuthState', state, {
    isClaims: isAzureSetupClaims,
    invalidMessage: 'Invalid or expired Azure setup OAuth state',
  });
}

function isAzureSetupClaims(claims: JwtPayload): claims is JwtPayload & AzureSetupOAuthStateClaims {
  return (
    typeof claims.organizationId === 'string' &&
    typeof claims.integrationId === 'string' &&
    typeof claims.userId === 'string'
  );
}
