import { STATUS_CODES } from 'node:http';
import { LogRepository, RequestLog, RequestLogSourceEnum } from '@novu/application-generic';
import {
  filterQueryAndRouteParams,
  filterSensitiveFields,
  filterSensitiveJson,
  SensitiveFieldMatcher,
  UserSessionData,
} from '@novu/shared';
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

type StoredErrorBody = {
  statusCode: number;
  message?: string | string[];
  path?: string;
  errors?: StoredFieldErrors;
};

// Integration routes take and return provider credentials, so their rows keep no body at all.
const INTEGRATIONS_ROUTE = '/v1/integrations';
const MAX_ERROR_BODY_BYTES = 2048;
const ELLIPSIS = '…';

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

/**
 * The row for a route decorated with @LogAnalytics (the triggers): both bodies and the full URL. With the
 * organization's `matcher`, matching keys of both bodies and matching query and route parameters are stored as
 * `[filtered]`; without it the row keeps what was sent.
 */
export function buildLog(
  req: RequestWithReqId,
  statusCode: number,
  data: unknown,
  user: UserSessionData | null,
  duration: number = 0,
  matcher?: SensitiveFieldMatcher
): RequestLogRow | null {
  const row = buildRowBase(req, statusCode, user, duration, new Date());

  if (!row) return null;

  // Filtered before `sanitizePayload` cuts a long body, since a cut body is no longer JSON the filter can read.
  return {
    ...row,
    ...getUrlAndPath(req, matcher),
    transaction_id: extractTransactionIdFromBody(req.body) || generateTransactionId(),
    request_body: sanitizePayload(matcher ? filterSensitiveFields(req.body, matcher) : req.body),
    response_body: serializeResponseBody(req, data, matcher),
  };
}

/**
 * The row for any other request made with a secret API key: who called which route and how it ended. No request
 * body and no query string, which can carry subscriber data and tokens. A response body only for an error (see
 * `buildErrorBody`). Dated when the request started, since it is written when the response closes. With the
 * organization's `matcher`, matching route parameters and keys of the error body are stored as `[filtered]`.
 */
export function buildApiKeyRequestLog(
  req: RequestWithReqId,
  statusCode: number,
  user: UserSessionData | null,
  { startedAt, duration }: { startedAt: number; duration: number },
  errorDto?: ErrorDto,
  matcher?: SensitiveFieldMatcher
): RequestLogRow | null {
  const row = buildRowBase(req, statusCode, user, duration, new Date(startedAt));

  if (!row) return null;

  const { url, path } = getUrlAndPath(req, matcher);

  return {
    ...row,
    url: stripQuery(url),
    path,
    transaction_id: '',
    request_body: '',
    response_body:
      errorDto && !isIntegrationsRoute(req) ? buildStoredErrorBody(req, errorDto, statusCode, matcher) : '',
  };
}

/** The URL as requested and its path, with matching query and route parameters set to `[filtered]`. */
function getUrlAndPath(
  req: RequestWithReqId,
  matcher: SensitiveFieldMatcher | undefined
): { url: string; path: string } {
  if (!matcher) return { url: req.originalUrl, path: req.path };

  return filterQueryAndRouteParams(req.originalUrl, req.path, req.route?.path, matcher);
}

/** Another URL of the same request, such as the one an error quotes, filtered like the request's own. */
function filterUrl(req: RequestWithReqId, url: string, matcher: SensitiveFieldMatcher): string {
  return filterQueryAndRouteParams(url, req.path, req.route?.path, matcher).url;
}

/**
 * The stored response body. With a matcher, matching keys are set to `[filtered]`, and an error's `path`, the URL it
 * answered, gets its parameters filtered too.
 */
function serializeResponseBody(
  req: RequestWithReqId,
  data: unknown,
  matcher: SensitiveFieldMatcher | undefined
): string {
  if (!matcher) return sanitizePayload(data as Record<string, unknown>);

  const filtered = filterSensitiveFields(data, matcher);
  const body = isErrorDto(filtered) ? { ...filtered, path: filterUrl(req, filtered.path, matcher) } : filtered;

  return sanitizePayload(body as Record<string, unknown>);
}

function isErrorDto(body: unknown): body is ErrorDto {
  return (
    typeof body === 'object' &&
    body !== null &&
    'statusCode' in body &&
    typeof (body as { path?: unknown }).path === 'string'
  );
}

/**
 * `buildErrorBody` with the path's route parameters filtered, then the matching keys of its JSON, so a field's errors
 * become `[filtered]` rather than disappearing. Filtering after the cap only shortens field errors; a word that
 * matches a key of the body itself, such as `code` in `statusCode`, can add a few bytes.
 */
function buildStoredErrorBody(
  req: RequestWithReqId,
  errorDto: ErrorDto,
  statusCode: number,
  matcher: SensitiveFieldMatcher | undefined
): string {
  if (!matcher) return buildErrorBody(errorDto, statusCode);

  return filterSensitiveJson(
    buildErrorBody({ ...errorDto, path: filterUrl(req, errorDto.path, matcher) }, statusCode),
    matcher
  );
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
    return JSON.stringify({
      statusCode,
      message: STATUS_CODES[statusCode] ?? STATUS_CODES[500],
      errorId: errorDto.errorId,
    });
  }

  return toCappedJson({
    statusCode,
    message: isMessage(errorDto.message) ? errorDto.message : undefined,
    path: stripQuery(errorDto.path),
    errors: getFieldErrors(errorDto),
  });
}

/**
 * The body as JSON of at most MAX_ERROR_BODY_BYTES (UTF-8) that still parses. Over the limit it keeps the first
 * field messages that fit, and drops them all only if none does; then it cuts the message, then the path.
 */
function toCappedJson(body: StoredErrorBody): string {
  if (fits(body)) return JSON.stringify(body);

  const fieldErrors = Object.entries(body.errors ?? {}).flatMap(([field, { messages }]) =>
    messages.map((message) => ({ field, message }))
  );
  const withFieldErrors = (count: number): StoredErrorBody => ({
    ...body,
    errors: count > 0 ? groupByField(fieldErrors.slice(0, count)) : undefined,
  });
  let capped = withFieldErrors(largestFitting(fieldErrors.length, (count) => fits(withFieldErrors(count))));

  if (!fits(capped)) capped = { ...capped, message: shortenMessage(capped) };
  if (!fits(capped) && capped.path) {
    capped = { ...capped, path: shortenToFit(capped.path, (path) => ({ ...capped, path })) };
  }

  return JSON.stringify(capped);
}

function fits(body: StoredErrorBody): boolean {
  return Buffer.byteLength(JSON.stringify(body)) <= MAX_ERROR_BODY_BYTES;
}

/** The largest count from 0 to `max` that fits, given that a smaller count never makes the body longer. */
function largestFitting(max: number, fitsCount: (count: number) => boolean): number {
  let low = 0;
  let high = max;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (fitsCount(middle)) low = middle;
    else high = middle - 1;
  }

  return low;
}

/** An array message keeps its first items, and only the first one is cut if even it alone is too long. */
function shortenMessage(body: StoredErrorBody): StoredErrorBody['message'] {
  const { message } = body;

  if (typeof message === 'string') return shortenToFit(message, (text) => ({ ...body, message: text }));
  if (!message?.length) return message;

  const count = largestFitting(message.length, (kept) => fits({ ...body, message: message.slice(0, kept) }));

  if (count > 0) return message.slice(0, count);

  const first = shortenToFit(message[0], (text) => ({ ...body, message: [text] }));

  return first === undefined ? undefined : [first];
}

/** `text` cut from its end, with an ellipsis, so the body `build` makes of it fits; undefined if nothing does. */
function shortenToFit(text: string, build: (text: string) => StoredErrorBody): string | undefined {
  if (fits(build(text))) return text;

  const cut = (kept: number) => `${text.slice(0, kept)}${ELLIPSIS}`;
  const kept = largestFitting(text.length - 1, (count) => fits(build(cut(count))));

  return kept > 0 ? cut(kept) : undefined;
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
  return groupByField(
    issues.flatMap((issue) =>
      Array.isArray(issue?.path) && typeof issue.message === 'string'
        ? [{ field: issue.path.map(String).join('.'), message: issue.message }]
        : []
    )
  );
}

function groupByField(fieldMessages: Array<{ field: string; message: string }>): StoredFieldErrors {
  const fieldErrors: StoredFieldErrors = {};

  for (const { field, message } of fieldMessages) {
    fieldErrors[field] = { messages: [...(fieldErrors[field]?.messages ?? []), message] };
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
  duration: number,
  createdAt: Date
): Omit<RequestLogRow, 'url' | 'path' | 'transaction_id' | 'request_body' | 'response_body'> | null {
  // Skip logging when user data is incomplete to prevent orphaned log entries
  if (!user?._id || !user?.organizationId || !user?.environmentId || !user?.scheme) return null;

  const requestId = getRequestId(req);

  if (!requestId) {
    return null;
  }

  return {
    id: requestId,
    created_at: LogRepository.formatDateTime64(createdAt),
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
