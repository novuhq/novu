import { ForbiddenException } from '@nestjs/common';
import { ApiAuthSchemeEnum } from '@novu/shared';

import { KEYLESS_ENVIRONMENT_PREFIX } from '../../inbox/utils/keyless.constants';

/** `Authorization: Internal <jwt>`: a short-lived token Novu's own backend mints to act as a member (EE only). */
export function isInternalAuthScheme(scheme: string | undefined): boolean {
  return scheme === ApiAuthSchemeEnum.INTERNAL;
}

/** `Authorization: Agent <jwt>`: the token a coding agent holds during agent setup, to act as a member (EE only). */
export function isAgentAuthScheme(scheme: string | undefined): boolean {
  return scheme === ApiAuthSchemeEnum.AGENT;
}

/**
 * Tokens that act for a member but are held by something else: an OAuth client, Novu's own backend or a coding
 * agent. They never read API keys or stored provider credentials, whatever the member's role.
 */
export function isDelegatedAuthScheme(scheme: string | undefined): boolean {
  return scheme === ApiAuthSchemeEnum.OAUTH2 || isInternalAuthScheme(scheme) || isAgentAuthScheme(scheme);
}

/**
 * Callers that never get raw traces: a failed send's trace can hold the provider's request headers, credentials
 * included, which API keys, OAuth and a coding agent's token never get. The dashboard keeps them, and so does the
 * Copilot's internal token, whose tools trim them.
 */
const RAW_TRACE_EXCLUDED_SCHEMES = new Set<string>([
  ApiAuthSchemeEnum.API_KEY,
  ApiAuthSchemeEnum.KEYLESS,
  ApiAuthSchemeEnum.OAUTH2,
  ApiAuthSchemeEnum.AGENT,
]);

/** Whether a response may carry the raw data of traces and execution details. */
export function canReadRawTraces(scheme: string | undefined): boolean {
  return !RAW_TRACE_EXCLUDED_SCHEMES.has(scheme ?? '');
}

export function isEnvironmentScopedAuthScheme(scheme: ApiAuthSchemeEnum): boolean {
  // `Internal` and `Agent` tokens are minted for one environment, so they cannot be pointed at another.
  return (
    scheme === ApiAuthSchemeEnum.API_KEY ||
    scheme === ApiAuthSchemeEnum.KEYLESS ||
    isInternalAuthScheme(scheme) ||
    isAgentAuthScheme(scheme)
  );
}

/**
 * Whether a list read stays in the caller's environment. An `Internal` token acts as a member, who sees every
 * environment of the organization on the dashboard, so it reads across them; it still writes to its own only.
 * An `Agent` token stays in Development for reads too.
 */
export function isEnvironmentScopedListScheme(scheme: ApiAuthSchemeEnum): boolean {
  return isEnvironmentScopedAuthScheme(scheme) && !isInternalAuthScheme(scheme);
}

export function assertEnvironmentScopedAccess(
  scheme: ApiAuthSchemeEnum,
  userEnvironmentId: string,
  requestedEnvironmentId?: string
): void {
  if (!isEnvironmentScopedAuthScheme(scheme)) {
    return;
  }

  if (requestedEnvironmentId && requestedEnvironmentId !== userEnvironmentId) {
    throw new ForbiddenException(
      'This authentication scheme is scoped to a single environment and cannot target a different `_environmentId`. ' +
        'Use credentials from the target environment, or authenticate with a session token.'
    );
  }
}

export function assertEnvironmentScopedAccessForValues(
  scheme: ApiAuthSchemeEnum,
  userEnvironmentId: string,
  values: Array<{ _environmentId: string }> | undefined
): void {
  if (!values?.length) {
    return;
  }

  for (const value of values) {
    assertEnvironmentScopedAccess(scheme, userEnvironmentId, value._environmentId);
  }
}

export function isResolvedKeylessAuthScheme(authScheme: string | undefined): boolean {
  return authScheme === ApiAuthSchemeEnum.KEYLESS;
}

export function isKeylessApplicationIdentifierHeader(value: string | undefined): boolean {
  return Boolean(value?.startsWith(KEYLESS_ENVIRONMENT_PREFIX));
}
