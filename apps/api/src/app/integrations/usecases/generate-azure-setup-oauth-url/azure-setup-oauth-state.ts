import { BadRequestException } from '@nestjs/common';
import { JwtPayload } from 'jsonwebtoken';
import { AzureSetupOAuthStateClaims, NovuTokens } from '../../../shared/services/novu-tokens.service';

export type AzureSetupState = Omit<AzureSetupOAuthStateClaims, 'iss'> & { environmentId: string };

const STATE_TTL_SECONDS = 15 * 60;

export function signAzureSetupState(novuTokens: NovuTokens, { environmentId, ...rest }: AzureSetupState): string {
  return novuTokens.sign('azureSetupOAuthState', { ...rest, iss: environmentId }, STATE_TTL_SECONDS).token;
}

export function verifyAzureSetupState(novuTokens: NovuTokens, state: string): AzureSetupState {
  const verification = novuTokens.verify('azureSetupOAuthState', state);
  if (!verification.ok || !isAzureSetupClaims(verification.claims)) {
    throw new BadRequestException('Invalid or expired Azure setup OAuth state');
  }

  const { iss, organizationId, integrationId, userId } = verification.claims;

  return { environmentId: iss, organizationId, integrationId, userId };
}

function isAzureSetupClaims(claims: JwtPayload): claims is JwtPayload & AzureSetupOAuthStateClaims {
  return (
    typeof claims.iss === 'string' &&
    typeof claims.organizationId === 'string' &&
    typeof claims.integrationId === 'string' &&
    typeof claims.userId === 'string'
  );
}
