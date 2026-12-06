import type { McpConnectionOAuthCallbackContext } from '@novu/dal';
import { EnvironmentId, McpConnectionScopeEnum } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';

import { NovuTokens } from '../../../../shared/services/novu-tokens.service';
import { readOAuthState, signOAuthState } from '../../../../shared/services/oauth-state-token';
import { buildAgentApiRootUrl } from '../../../shared/util/agent-api-root-url';
import { MCP_OAUTH_CALLBACK_PATH } from './mcp-oauth.constants';

/**
 * Persisted fat OAuth callback fields — canonical shape is the DAL entity type
 * on `mcp_connection.oauthState.callbackContext`.
 */
export type McpOAuthCallbackContext = McpConnectionOAuthCallbackContext;

/**
 * Full OAuth callback context after rehydration. Historically this entire
 * object was signed into the authorize URL's `state` parameter. Several
 * authorization servers (notably Campfire) reject `state` values over 512
 * characters, so fat fields now live on the connection row and only a short
 * {@link McpOAuthStateRef} round-trips through the AS.
 */
export interface McpOAuthState extends Omit<McpOAuthCallbackContext, 'scope'> {
  environmentId: string;
  organizationId: string;
  /** When set, persist server-wide tool auto-approve in `agent_tool_trust` after OAuth succeeds. */
  trustToolsOnConnect?: boolean;
  /** Narrowed from the persisted string union for API consumers. */
  scope: McpConnectionScopeEnum;
}

/**
 * What the OAuth `state` parameter carries: enough to find the pending connection and check its
 * `oauthState.stateNonce`. `trustToolsOnConnect` stays in the URL (not on the row) so the setup-card
 * Connect / Auto-approve buttons can share one pending session while still differing on tool trust.
 */
export interface McpOAuthStateRef {
  environmentId: string;
  /** Pending `mcp_connection` row — survives callback even after `oauthState` is cleared. */
  connectionId: string;
  nonce: string;
  trustToolsOnConnect?: boolean;
}

/** Some authorization servers (Campfire) refuse a `state` over 512 characters. */
export type McpOAuthStateClaims = {
  iss: EnvironmentId;
  sub: string;
  nonce: string;
  trustToolsOnConnect?: true;
};

declare module '../../../../shared/services/novu-tokens.service' {
  interface TokenClaims {
    mcpOAuthState: McpOAuthStateClaims;
  }
}

export function signMcpOAuthState(novuTokens: NovuTokens, ref: McpOAuthStateRef): string {
  return signOAuthState(novuTokens, 'mcpOAuthState', {
    environmentId: ref.environmentId,
    sub: ref.connectionId,
    nonce: ref.nonce,
    ...(ref.trustToolsOnConnect ? { trustToolsOnConnect: true as const } : {}),
  });
}

export function verifyMcpOAuthState(novuTokens: NovuTokens, state: string): McpOAuthStateRef {
  const { sub, ...ref } = readOAuthState(novuTokens, 'mcpOAuthState', state, {
    isClaims: isMcpOAuthStateClaims,
    invalidMessage: 'Invalid OAuth state parameter.',
    expiredMessage: 'OAuth state expired. Restart the authorisation flow.',
  });

  return { ...ref, connectionId: sub };
}

function isMcpOAuthStateClaims(claims: JwtPayload): claims is JwtPayload & McpOAuthStateClaims {
  return typeof claims.sub === 'string' && typeof claims.nonce === 'string';
}

export function mergeCallbackContextIntoOAuthState(
  callbackContext: McpOAuthCallbackContext,
  owner: { environmentId: string; organizationId: string; trustToolsOnConnect?: boolean }
): McpOAuthState {
  return {
    ...callbackContext,
    environmentId: owner.environmentId,
    organizationId: owner.organizationId,
    scope: callbackContext.scope as McpConnectionScopeEnum,
    ...(owner.trustToolsOnConnect ? { trustToolsOnConnect: true } : {}),
  };
}

export function buildMcpOAuthRedirectUri(): string {
  return `${buildAgentApiRootUrl()}${MCP_OAUTH_CALLBACK_PATH}`;
}
