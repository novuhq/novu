import { HttpException } from '@nestjs/common';
import {
  AgentRuntimeBadRequestError,
  AgentRuntimeForbiddenError,
  AgentRuntimeNotFoundError,
  AgentRuntimeRateLimitedError,
  AgentRuntimeUnauthorizedError,
} from '@novu/application-generic';
import { captureException } from '@sentry/node';
import { env } from '../../../../config/env';

export interface AgentSentryContext {
  component: string;
  operation?: string;
  agentId?: string;
  agentIdentifier?: string;
  integrationIdentifier?: string;
  platform?: string;
  sessionId?: string;
  extra?: Record<string, unknown>;
}

function isSentryEnabled(): boolean {
  return Boolean(env.SENTRY_DSN);
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Slack Web API errors meaning the stored bot token is no longer accepted (app reinstalled,
 * token revoked, workspace deactivated). Customer setup, not a Novu bug: log it, don't report it.
 */
const SLACK_CREDENTIAL_ERROR_CODES = new Set([
  'invalid_auth',
  'not_authed',
  'token_revoked',
  'token_expired',
  'account_inactive',
]);

const MAX_CAUSE_DEPTH = 5;

function getSlackApiErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') {
    return undefined;
  }

  const error = (err as { data?: { error?: unknown } }).data?.error;

  return typeof error === 'string' ? error : undefined;
}

/** True when the error, or anything in its `cause` chain, is a Slack credential rejection. */
function isSlackCredentialError(err: unknown): boolean {
  let current: unknown = err;

  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current && typeof current === 'object'; depth++) {
    const code = getSlackApiErrorCode(current);

    if (code && SLACK_CREDENTIAL_ERROR_CODES.has(code)) {
      return true;
    }

    current = (current as { cause?: unknown }).cause;
  }

  return false;
}

export function shouldSkipCapture(err: unknown): boolean {
  if (isSlackCredentialError(err)) {
    return true;
  }

  if (err instanceof HttpException) {
    const status = err.getStatus();

    if (status >= 400 && status < 500) {
      return true;
    }
  }

  if (
    err instanceof AgentRuntimeUnauthorizedError ||
    err instanceof AgentRuntimeForbiddenError ||
    err instanceof AgentRuntimeBadRequestError ||
    err instanceof AgentRuntimeNotFoundError ||
    err instanceof AgentRuntimeRateLimitedError
  ) {
    return true;
  }

  return false;
}

function buildScope(context: AgentSentryContext, level: 'error' | 'warning') {
  return {
    level,
    tags: {
      feature: 'agents',
      component: context.component,
      ...(context.operation ? { operation: context.operation } : {}),
      ...(context.agentId ? { agentId: context.agentId } : {}),
      ...(context.agentIdentifier ? { agentIdentifier: context.agentIdentifier } : {}),
      ...(context.platform ? { platform: context.platform } : {}),
    },
    extra: {
      ...(context.integrationIdentifier ? { integrationIdentifier: context.integrationIdentifier } : {}),
      ...(context.sessionId ? { sessionId: context.sessionId } : {}),
      ...context.extra,
    },
  };
}

/** Report unexpected agent failures to Sentry (skipped when SENTRY_DSN is unset). */
export function captureAgentException(err: unknown, context: AgentSentryContext): void {
  if (!isSentryEnabled() || shouldSkipCapture(err)) {
    return;
  }

  captureException(toError(err), buildScope(context, 'error'));
}

/** Report degraded-but-handled agent paths to Sentry at warning level. */
export function captureAgentWarning(err: unknown, context: AgentSentryContext): void {
  if (!isSentryEnabled() || shouldSkipCapture(err)) {
    return;
  }

  captureException(toError(err), buildScope(context, 'warning'));
}
