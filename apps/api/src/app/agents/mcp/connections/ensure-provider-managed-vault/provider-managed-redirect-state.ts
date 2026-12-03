import { BadRequestException } from '@nestjs/common';
import { JwtPayload } from 'jsonwebtoken';

import { McpProviderRedirectClaims, NovuTokens } from '../../../../shared/services/novu-tokens.service';
import { buildAgentApiRootUrl } from '../../../shared/util/agent-api-root-url';

/**
 * Public path mounted under `AgentsMcpOAuthController`. Receives the click on
 * the in-channel "Connect from provider" link, marks the connection row as
 * `connected` (the click itself is the user-intent signal, mirroring the
 * dashboard "Add from Claude" model), and 302s to the provider's vault UI.
 */
export const PROVIDER_MANAGED_REDIRECT_PATH = '/v1/agents/mcp/provider-managed/redirect';

/**
 * Signed payload (a NovuTokens JWT) that round-trips through the in-thread "Connect from provider"
 * link. Provider-managed MCPs have no Novu OAuth callback, so we use this
 * Novu-owned intermediate redirect as the user-intent signal: opening the link
 * is what flips the connection row to `connected`, immediately before we
 * forward the user to Claude's vault UI to finish OAuth.
 *
 * Lifetime is intentionally long (24h) — the user might leave the setup card
 * untouched in a Slack thread for a while before coming back to click. The
 * signed payload itself stays compact because we re-derive the Claude URL
 * from the state at click time, instead of round-tripping a full URL.
 */
export type ProviderManagedRedirectState = Omit<McpProviderRedirectClaims, 'iss'> & { environmentId: string };

/** Maximum lifetime of a signed redirect link before re-issue is required. */
const PROVIDER_MANAGED_REDIRECT_TTL_SECONDS = 24 * 60 * 60;

const REQUIRED_STRING_CLAIMS = [
  'iss',
  'organizationId',
  'connectionId',
  'agentId',
  'agentMcpServerId',
  'subscriberId',
  'mcpId',
  'externalVaultId',
] as const;

export function signProviderManagedRedirectState(
  novuTokens: NovuTokens,
  { environmentId, ...rest }: ProviderManagedRedirectState
): string {
  return novuTokens.sign('mcpProviderRedirect', { ...rest, iss: environmentId }, PROVIDER_MANAGED_REDIRECT_TTL_SECONDS)
    .token;
}

/** The controller renders the "link expired" page when the message says `redirect state expired`. */
export function verifyProviderManagedRedirectState(
  novuTokens: NovuTokens,
  state: string
): ProviderManagedRedirectState {
  const verification = novuTokens.verify('mcpProviderRedirect', state);
  if (verification.ok === false && verification.reason === 'expired') {
    throw new BadRequestException('Provider-managed redirect state expired. Restart the setup flow.');
  }
  if (!verification.ok || !isProviderRedirectClaims(verification.claims)) {
    throw new BadRequestException('Invalid provider-managed redirect state.');
  }

  const { iss, iat: _iat, exp: _exp, ...rest } = verification.claims;

  return { ...rest, environmentId: iss };
}

function isProviderRedirectClaims(claims: JwtPayload): claims is JwtPayload & McpProviderRedirectClaims {
  return REQUIRED_STRING_CLAIMS.every((key) => typeof claims[key] === 'string' && claims[key].length > 0);
}

export function buildProviderManagedRedirectUrl(signedState: string): string {
  return `${buildAgentApiRootUrl()}${PROVIDER_MANAGED_REDIRECT_PATH}?state=${encodeURIComponent(signedState)}`;
}
