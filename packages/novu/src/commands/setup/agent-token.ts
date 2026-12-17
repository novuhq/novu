/**
 * What the CLI reads from the token in the setup prompt before sending it anywhere. The signature is not
 * checked here: only the API can do that. This is for telling the agent early, and clearly, that a token is
 * malformed or already expired.
 */
export type AgentTokenClaims = {
  organizationId: string;
  environmentId: string;
  /** When the token stops working. */
  expiresAt: Date;
};

export class InvalidAgentTokenError extends Error {}

export function readAgentTokenClaims(token: string): AgentTokenClaims {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new InvalidAgentTokenError('The token is not in the expected format.');
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new InvalidAgentTokenError('The token is not in the expected format.');
  }

  const { organizationId, environmentId, exp } = payload ?? {};
  if (typeof organizationId !== 'string' || typeof environmentId !== 'string' || typeof exp !== 'number') {
    throw new InvalidAgentTokenError('The token is not in the expected format.');
  }

  return { organizationId, environmentId, expiresAt: new Date(exp * 1000) };
}
