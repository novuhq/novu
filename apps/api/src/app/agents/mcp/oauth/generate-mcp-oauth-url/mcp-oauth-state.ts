import { BadRequestException } from '@nestjs/common';
import type { McpConnectionOAuthCallbackContext } from '@novu/dal';
import { McpConnectionScopeEnum } from '@novu/shared';
import { JwtPayload } from 'jsonwebtoken';

import { McpOAuthStateClaims, NovuTokens } from '../../../../shared/services/novu-tokens.service';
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

const STATE_TTL_SECONDS = 5 * 60;

export function signMcpOAuthState(novuTokens: NovuTokens, ref: McpOAuthStateRef): string {
  return novuTokens.sign(
    'mcpOAuthState',
    {
      iss: ref.environmentId,
      sub: ref.connectionId,
      nonce: ref.nonce,
      ...(ref.trustToolsOnConnect ? { trustToolsOnConnect: true as const } : {}),
    },
    STATE_TTL_SECONDS
  ).token;
}

export function verifyMcpOAuthState(novuTokens: NovuTokens, state: string): McpOAuthStateRef {
  const verification = novuTokens.verify('mcpOAuthState', state);
  if (verification.ok === false && verification.reason === 'expired') {
    throw new BadRequestException('OAuth state expired. Restart the authorisation flow.');
  }
  if (!verification.ok || !isMcpOAuthStateClaims(verification.claims)) {
    throw new BadRequestException('Invalid OAuth state parameter.');
  }

  const { iss, sub, nonce, trustToolsOnConnect } = verification.claims;

  return { environmentId: iss, connectionId: sub, nonce, ...(trustToolsOnConnect ? { trustToolsOnConnect } : {}) };
}

function isMcpOAuthStateClaims(claims: JwtPayload): claims is JwtPayload & McpOAuthStateClaims {
  return typeof claims.iss === 'string' && typeof claims.sub === 'string' && typeof claims.nonce === 'string';
}

/** Rebuild {@link McpOAuthState} from the row-persisted callback context plus the verified state. */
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
