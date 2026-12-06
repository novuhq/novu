import { STATUS_CODES } from 'node:http';
import { LogRepository, RequestLog, RequestLogSourceEnum } from '@novu/application-generic';
import { UserSessionData } from '@novu/shared';
import type { ErrorDto } from '../../../error-dto';
import { sanitizePayload } from '../../../utils/payload-sanitizer';
import { normalizeRoutePath } from '../../auth/api-key-revocation/api-key-revocation.policy';
import { generateTransactionId } from '../helpers/generate-transaction-id';
import { RequestWithReqId } from '../middleware/request-id.middleware';
import { getApiKeyLast4 } from './api-key-last4';
import { getClientIp } from './client-ip';
import { getRequestId } from './request-transaction.util';

/** A `requests_v2` row as the API writes it. ClickHouse fills `transaction_ids`, and the repository `expires_at`. */
export type RequestLogRow = Omit<RequestLog, 'expires_at' | 'transaction_ids'>;

type StoredFieldErrors = Record<string, { messages: string[] }>;

// Integration routes take and return provider credentials, so their rows keep no body at all.
const INTEGRATIONS_ROUTE = '/v1/integrations';
const MAX_ERROR_BODY_LENGTH = 2048;

function extractTransactionIdFromBody(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;

  const singleBody = body as { transactionId?: string };
  if (singleBody.transactionId) return singleBody.transactionId;

  const bulkBody = body as { events?: Array<{ transactionId?: string }> };
  if (Array.isArray(bulkBody.events)) {
    const ids = bulkBody.events.map((e) => e.transactionId).filter(Boolean);
    if (ids.length > 0) return ids.join(',');
  }

  return undefined;
}

/** The row for a route decorated with @LogAnalytics (the triggers): both bodies and the full URL. */
export function buildLog(
  req: RequestWithReqId,
  statusCode: number,
  data: unknown,
  user: UserSessionData | null,
  duration: number = 0
): RequestLogRow | null {
  const row = buildRowBase(req, statusCode, user, duration);

  if (!row) return null;

  return {
    ...row,
    url: req.originalUrl,
    transaction_id: extractTransactionIdFromBody(req.body) || generateTransactionId(),
    request_body: sanitizePayload(req.body),
    response_body: sanitizePayload(data as Record<string, unknown>),
  };
}

/**
 * The row for any other request made with a secret API key: who called which route and how it ended. No request
 * body and no query string, which can carry subscriber data and tokens. A response body only for an error (see
 * `buildErrorBody`).
 */
export function buildApiKeyRequestLog(
  req: RequestWithReqId,
  statusCode: number,
  user: UserSessionData | null,
  duration: number,
  errorDto?: ErrorDto
): RequestLogRow | null {
  const row = buildRowBase(req, statusCode, user, duration);

  if (!row) return null;

  return {
    ...row,
    url: stripQuery(req.originalUrl),
    transaction_id: '',
    request_body: '',
    response_body: errorDto && !isIntegrationsRoute(req) ? buildErrorBody(errorDto, statusCode) : '',
  };
}

function isIntegrationsRoute(req: RequestWithReqId): boolean {
  const routePath = req.route?.path;

  if (typeof routePath !== 'string') return false;

  const route = normalizeRoutePath(routePath);

  return route === INTEGRATIONS_ROUTE || route.startsWith(`${INTEGRATIONS_ROUTE}/`);
}

/**
 * A fixed shape that says what failed. A 4xx keeps the message, the path without its query string, and each invalid
 * field with its messages, but not the field values: class-validator puts every value sent in a 422. The message is
 * kept as the exception wrote it, so it can still quote input. A 5xx keeps only the status's name and the error id,
 * because the exception's own message can carry a provider's reply.
 */
function buildErrorBody(errorDto: ErrorDto, statusCode: number): string {
  if (statusCode >= 500) {
    return sanitizePayload(
      { statusCode, message: STATUS_CODES[statusCode] ?? STATUS_CODES[500], errorId: errorDto.errorId },
      MAX_ERROR_BODY_LENGTH
    );
  }

  return sanitizePayload(
    {
      statusCode,
      message: isMessage(errorDto.message) ? errorDto.message : undefined,
      path: stripQuery(errorDto.path),
      errors: getFieldErrors(errorDto),
    },
    MAX_ERROR_BODY_LENGTH
  );
}

function isMessage(message: unknown): message is string | string[] {
  return typeof message === 'string' || (Array.isArray(message) && message.every((item) => typeof item === 'string'));
}

/**
 * A command's 422 lists its fields as `errors: { [field]: { messages, value } }`; a Zod 400 as
 * `ctx.errors: [{ path, message }]`. Anything else isn't kept.
 */
function getFieldErrors(errorDto: ErrorDto): StoredFieldErrors | undefined {
  const errors = 'errors' in errorDto ? errorDto.errors : (errorDto.ctx as { errors?: unknown } | undefined)?.errors;
  const fieldErrors = Array.isArray(errors) ? fromIssues(errors) : fromConstraints(errors);

  return Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined;
}

function fromIssues(issues: Array<{ path?: unknown; message?: unknown } | undefined>): StoredFieldErrors {
  const fieldErrors: StoredFieldErrors = {};

  for (const issue of issues) {
    if (Array.isArray(issue?.path) && typeof issue.message === 'string') {
      const field = issue.path.map(String).join('.');
      fieldErrors[field] = { messages: [...(fieldErrors[field]?.messages ?? []), issue.message] };
    }
  }

  return fieldErrors;
}

function fromConstraints(constraints: unknown): StoredFieldErrors {
  const fieldErrors: StoredFieldErrors = {};

  if (!constraints || typeof constraints !== 'object') return fieldErrors;

  for (const [field, constraint] of Object.entries(constraints as Record<string, { messages?: unknown } | undefined>)) {
    if (isMessage(constraint?.messages)) {
      fieldErrors[field] = { messages: [constraint.messages].flat() };
    }
  }

  return fieldErrors;
}

function buildRowBase(
  req: RequestWithReqId,
  statusCode: number,
  user: UserSessionData | null,
  duration: number
): Omit<RequestLogRow, 'url' | 'transaction_id' | 'request_body' | 'response_body'> | null {
  // Skip logging when user data is incomplete to prevent orphaned log entries
  if (!user?._id || !user?.organizationId || !user?.environmentId || !user?.scheme) return null;

  const requestId = getRequestId(req);

  if (!requestId) {
    return null;
  }

  return {
    id: requestId,
    created_at: LogRepository.formatDateTime64(new Date()),
    path: req.path,
    url_pattern: req.route?.path ?? '',
    hostname: req.hostname,
    status_code: statusCode,
    method: req.method,
    ip: getClientIp(req) || '',
    user_agent: req.headers['user-agent'] || '',
    user_id: user._id,
    organization_id: user.organizationId,
    environment_id: user.environmentId,
    auth_type: user.scheme,
    duration_ms: duration,
    source: RequestLogSourceEnum.HTTP,
    api_key_last4: getApiKeyLast4(req) ?? '',
  };
}

export function stripQuery(url: string | undefined): string {
  if (!url) return '';
  const questionMark = url.indexOf('?');

  return questionMark === -1 ? url : url.slice(0, questionMark);
}
