import { EnvironmentId } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';

import { NovuTokens } from '../../../../shared/services/novu-tokens.service';
import { OAuthState, readOAuthState, signOAuthState } from '../../../../shared/services/oauth-state-token';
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
export type McpProviderRedirectClaims = {
  iss: EnvironmentId;
  organizationId: string;
  connectionId: string;
  agentId: string;
  agentMcpServerId: string;
  subscriberId: string;
  mcpId: string;
  externalVaultId: string;
  externalWorkspaceId?: string;
  conversationId?: string;
  toolUseId?: string;
  agentIdentifier?: string;
  integrationIdentifier?: string;
  platform?: string;
  platformThreadId?: string;
};

declare module '../../../../shared/services/novu-tokens.service' {
  interface TokenClaims {
    mcpProviderRedirect: McpProviderRedirectClaims;
  }
}

export type ProviderManagedRedirectState = OAuthState<'mcpProviderRedirect'>;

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

export function signProviderManagedRedirectState(novuTokens: NovuTokens, state: ProviderManagedRedirectState): string {
  return signOAuthState(novuTokens, 'mcpProviderRedirect', state);
}

/** Throws `OAuthStateRejectedException` for an expired or invalid link. */
export function verifyProviderManagedRedirectState(
  novuTokens: NovuTokens,
  state: string
): ProviderManagedRedirectState {
  return readOAuthState(novuTokens, 'mcpProviderRedirect', state, {
    isClaims: isProviderRedirectClaims,
    invalidMessage: 'Invalid provider-managed redirect state.',
    expiredMessage: 'Provider-managed redirect state expired. Restart the setup flow.',
  });
}

function isProviderRedirectClaims(claims: JwtPayload): claims is JwtPayload & McpProviderRedirectClaims {
  return REQUIRED_STRING_CLAIMS.every((key) => typeof claims[key] === 'string' && claims[key].length > 0);
}

export function buildProviderManagedRedirectUrl(signedState: string): string {
  return `${buildAgentApiRootUrl()}${PROVIDER_MANAGED_REDIRECT_PATH}?state=${encodeURIComponent(signedState)}`;
}
