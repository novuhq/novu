import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiSecurity } from '@nestjs/swagger';

export const API_KEY_SWAGGER_SECURITY_NAME = 'secretKey';
export const BEARER_SWAGGER_SECURITY_NAME = 'bearerAuth';

export const OAUTH_ACCESSIBLE_METADATA_KEY = 'oauth_accessible';

export const AGENT_ACCESSIBLE_METADATA_KEY = 'agent_accessible';

export function ExternalApiAccessible() {
  return applyDecorators(SetMetadata('external_api_accessible', true), ApiSecurity(API_KEY_SWAGGER_SECURITY_NAME));
}

export function OAuthAccessible() {
  return applyDecorators(SetMetadata(OAUTH_ACCESSIBLE_METADATA_KEY, true), ApiSecurity(BEARER_SWAGGER_SECURITY_NAME));
}

/**
 * Opens a route to `Authorization: Agent <jwt>`, the token a coding agent holds during agent setup. That token
 * is for the Development environment only, so never put this on a route that reads or rotates API keys,
 * reaches another environment (sync, publish) or manages members, billing or the organization.
 */
export function AgentAccessible() {
  return SetMetadata(AGENT_ACCESSIBLE_METADATA_KEY, true);
}
