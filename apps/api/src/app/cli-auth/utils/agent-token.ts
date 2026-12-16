import { createHmac } from 'node:crypto';
import { AGENT_AUTH_AUDIENCE, AGENT_AUTH_TOKEN_TTL_SECONDS, getEEAuthProvider } from '@novu/shared';

export type AgentTokenIdentity = {
  userId: string;
  organizationId: string;
  /** The organization's Development environment: the only one the token acts in. */
  environmentId: string;
  /** The Clerk id of the Novu staff member impersonating the member, so the audit log credits them. */
  impersonatorId?: string;
};

/** The secret the `Agent` strategy in ee-auth verifies with. Empty means the scheme is off. */
export function getAgentAuthSecret(): string {
  return process.env.NOVU_AGENT_AUTH_SECRET ?? '';
}

/**
 * Agent tokens exist only on Novu Cloud: an enterprise deployment that is not self-hosted, signs members in
 * with Clerk and sets `NOVU_AGENT_AUTH_SECRET`. The strategy that accepts the token lives in ee-auth and
 * checks the member's live Clerk membership, so anywhere else a minted token would open nothing.
 */
export function isAgentAuthEnabled(): boolean {
  return (
    process.env.NOVU_ENTERPRISE === 'true' &&
    process.env.IS_SELF_HOSTED !== 'true' &&
    getEEAuthProvider() === 'clerk' &&
    Boolean(getAgentAuthSecret())
  );
}

function base64UrlJson(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

/**
 * Mints the HS256 JWT the API accepts as `Authorization: Agent <jwt>`. It names one member, one organization
 * and that organization's Development environment, and stops working after `AGENT_AUTH_TOKEN_TTL_SECONDS`.
 * Nothing is stored, so it can't be revoked before then.
 */
export function mintAgentToken({
  userId,
  organizationId,
  environmentId,
  impersonatorId,
  nowSeconds = Math.floor(Date.now() / 1000),
}: AgentTokenIdentity & { nowSeconds?: number }): { accessToken: string; accessTokenExpiresAt: string } {
  const secret = getAgentAuthSecret();
  if (!secret) {
    throw new Error('NOVU_AGENT_AUTH_SECRET is not set; cannot mint an agent token');
  }

  const expiresAtSeconds = nowSeconds + AGENT_AUTH_TOKEN_TTL_SECONDS;
  const header = base64UrlJson({ alg: 'HS256', typ: 'JWT' });
  const payload = base64UrlJson({
    sub: userId,
    organizationId,
    environmentId,
    // Clerk's claim for who is really acting, as on the dashboard session that asked for the token.
    ...(impersonatorId ? { act: { sub: impersonatorId } } : {}),
    aud: AGENT_AUTH_AUDIENCE,
    iat: nowSeconds,
    exp: expiresAtSeconds,
  });
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');

  return {
    accessToken: `${header}.${payload}.${signature}`,
    accessTokenExpiresAt: new Date(expiresAtSeconds * 1000).toISOString(),
  };
}
