import { STATUS_CODES } from 'node:http';
import { LogRepository, RequestLog, RequestLogSourceEnum } from '@novu/application-generic';
import {
  FILTERED_VALUE,
  filterQueryAndRouteParams,
  filterSensitiveFields,
  formatRedactionPath,
  MAX_SENSITIVE_FIELD_DEPTH,
  RedactionFilteredField,
  SensitiveFieldMatcher,
  UserSessionData,
} from '@novu/shared';
import { escapeRegExp } from 'lodash';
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
// ErrorDto fields Novu sets itself, which never quote the request.
const GENERATED_ERROR_FIELDS = new Set(['timestamp', 'errorId']);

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
  duration: number,
  matcher?: SensitiveFieldMatcher
): RequestLogRow | null {
  const row = buildTriggerRow(req, statusCode, user, duration, matcher);

  return row && { ...row, response_body: serializeBody(matcher ? filterSensitiveFields(data, matcher) : data) };
}

/** `buildLog` for a trigger the exception filter answered, with the error it answered (see `filterErrorDto`). */
export function buildErrorLog(
  req: RequestWithReqId,
  statusCode: number,
  errorDto: ErrorDto,
  user: UserSessionData | null,
  matcher?: SensitiveFieldMatcher
): RequestLogRow | null {
  const row = buildTriggerRow(req, statusCode, user, 0, matcher);

  return (
    row && {
      ...row,
      response_body: serializeBody(
        matcher ? filterErrorDto(replaceParamValues(errorDto, req, matcher), row.url, matcher) : errorDto
      ),
    }
  );
}

/**
 * The row for any other request made with a secret API key: who called which route and how it ended. No request
 * body and no query string, which can carry subscriber data and tokens. A response body only for an error (see
 * `buildErrorBody`). Dated when the request started, since it is written when the response closes. With the
 * organization's `matcher`, matching route parameters and field errors are stored as `[filtered]`.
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

  const { url, path } = getUrlAndPath(req, stripQuery(req.originalUrl), matcher);

  return {
    ...row,
    url,
    path,
    transaction_id: '',
    request_body: '',
    response_body:
      errorDto && !isIntegrationsRoute(req)
        ? buildErrorBody(matcher ? replaceParamValues(errorDto, req, matcher) : errorDto, statusCode, url, matcher)
        : '',
  };
}

/**
 * The error with each value sent in a route or query parameter whose name matches set to `[filtered]` wherever its
 * text quotes it, as `Subscriber 'abc' was not found` quotes a route's subscriber ID: the row's URL holds `[filtered]`
 * in their place, so its error mustn't keep them. Matched anywhere, even inside a longer word, as sent decoded or
 * URL-encoded (`%20` or `+` for a space), since a log message replaced too much loses less than one that keeps a token.
 * The `timestamp` and `errorId` Novu sets never quote the request, so they stay as they are.
 */
function replaceParamValues(errorDto: ErrorDto, req: RequestWithReqId, matcher: SensitiveFieldMatcher): ErrorDto {
  const values = getMatchingParamValues(req, matcher);
  if (values.length === 0) {
    return errorDto;
  }

  // One pass, so a value is never matched inside a `[filtered]` that replaced another.
  const quoted = new RegExp(values.map(escapeRegExp).join('|'), 'g');

  return Object.fromEntries(
    Object.entries(errorDto).map(([key, value]) => [
      key,
      GENERATED_ERROR_FIELDS.has(key) ? value : replaceInStrings(value, quoted, 1),
    ])
  ) as ErrorDto;
}

function getMatchingParamValues(req: RequestWithReqId, matcher: SensitiveFieldMatcher): string[] {
  const queryStart = req.originalUrl.indexOf('?');
  const query = queryStart === -1 ? [] : [...new URLSearchParams(req.originalUrl.slice(queryStart + 1))];
  // Express and URLSearchParams hand over decoded values; an error may quote one encoded, as a URL holds it.
  const values = [...Object.entries(req.params ?? {}), ...query]
    .filter(([name, value]) => typeof value === 'string' && value !== '' && matcher.match(name))
    .flatMap(([, value]) => {
      const encoded = encodeURIComponent(value);

      return [value, encoded, encoded.replace(/%20/g, '+')];
    });

  // Longest first, so a value that contains another is replaced whole.
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

/** `value` with `quoted` replaced in its strings, down to `MAX_SENSITIVE_FIELD_DEPTH` levels like the key filter. */
function replaceInStrings<T>(value: T, quoted: RegExp, depth = 0): T {
  if (typeof value === 'string') {
    return value.replace(quoted, FILTERED_VALUE) as T;
  }
  if (depth >= MAX_SENSITIVE_FIELD_DEPTH) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceInStrings(item, quoted, depth + 1)) as T;
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceInStrings(item, quoted, depth + 1)])
    ) as T;
  }

  return value;
}

/**
 * What @LogAnalytics rows share, all but the response body. The request body is filtered before `sanitizePayload`
 * cuts a long one, since a cut body is no longer JSON the filter can read.
 */
function buildTriggerRow(
  req: RequestWithReqId,
  statusCode: number,
  user: UserSessionData | null,
  duration: number,
  matcher: SensitiveFieldMatcher | undefined
): Omit<RequestLogRow, 'response_body'> | null {
  const row = buildRowBase(req, statusCode, user, duration, new Date());

  if (!row) return null;

  return {
    ...row,
    ...getUrlAndPath(req, req.originalUrl, matcher),
    transaction_id: extractTransactionIdFromBody(req.body) || generateTransactionId(),
    request_body: serializeBody(matcher ? filterSensitiveFields(req.body, matcher) : req.body),
  };
}

function serializeBody(body: unknown): string {
  return sanitizePayload(body as Record<string, unknown>);
}

/** `url`, a URL of the request, and the request's path, with matching query and route parameters set to `[filtered]`. */
function getUrlAndPath(
  req: RequestWithReqId,
  url: string,
  matcher: SensitiveFieldMatcher | undefined
): { url: string; path: string } {
  return matcher ? filterQueryAndRouteParams(url, req.path, req.route?.path, matcher) : { url, path: req.path };
}

/**
 * The error with what the caller sent filtered: its message, context and field errors like a body, and the fields a
 * payload schema error names in `field` rather than in a key. Its own fields stay, since a word such as `code` or
 * `id` would wipe `statusCode` or `errorId`; its path, the URL it answered, becomes the row's filtered URL.
 */
function filterErrorDto(errorDto: ErrorDto, url: string, matcher: SensitiveFieldMatcher): ErrorDto {
  return {
    ...errorDto,
    path: url,
    message: filterSensitiveFields(errorDto.message, matcher),
    ctx: filterNamedFieldValues(filterSensitiveFields(errorDto.ctx, matcher), matcher),
    ...('errors' in errorDto && { errors: filterSensitiveFields(errorDto.errors, matcher) }),
  };
}

/** A payload schema error lists each invalid field as `{ field, value }` (`PayloadValidationException`). */
function filterNamedFieldValues(ctx: object | undefined, matcher: SensitiveFieldMatcher): object | undefined {
  if (!ctx || !('errors' in ctx) || !Array.isArray(ctx.errors)) return ctx;

  return {
    ...ctx,
    errors: ctx.errors.map((error: unknown) =>
      isNamedFieldError(error) && matcher.match(error.field) ? { ...error, value: FILTERED_VALUE } : error
    ),
  };
}

/** An error that names its field in `field`, not in a key, so the word list is matched against that name. */
export function isNamedFieldError(error: unknown): error is { field: string; value: unknown } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'value' in error &&
    'field' in error &&
    typeof error.field === 'string'
  );
}

/**
 * The values this file's error filters replaced under a field's name rather than a key, in a stored response body: a
 * payload schema error's `ctx.errors[i].value` (`buildErrorLog`) and an API key row's `errors[field].messages`
 * (`buildErrorBody`). A key match is `listFilteredFields`'s to find. Paths start at `root`.
 */
export function listFilteredErrorFields(
  root: string,
  responseBody: string,
  matcher: SensitiveFieldMatcher
): RedactionFilteredField[] {
  const body = parseJsonObject(responseBody);
  const namedErrors = isRecord(body?.ctx) && Array.isArray(body.ctx.errors) ? body.ctx.errors : [];
  const fieldErrors = isRecord(body?.errors) ? Object.entries(body.errors) : [];
  const toField = (path: Array<string | number>, word: string | undefined) =>
    word ? [{ path: formatRedactionPath([root, ...path]), word }] : [];

  return [
    ...namedErrors.flatMap((error: unknown, index) =>
      toField(
        ['ctx', 'errors', index, 'value'],
        isNamedFieldError(error) && error.value === FILTERED_VALUE ? matcher.match(error.field) : undefined
      )
    ),
    ...fieldErrors.flatMap(([field, error]) =>
      toField(['errors', field, 'messages', 0], isFilteredFieldError(error) ? matcher.match(field) : undefined)
    ),
  ];
}

function isFilteredFieldError(error: unknown): boolean {
  return (
    isRecord(error) &&
    Array.isArray(error.messages) &&
    error.messages.length === 1 &&
    error.messages[0] === FILTERED_VALUE
  );
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(text);

    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
 * because the exception's own message can carry a provider's reply. With the organization's `matcher`, a field whose
 * name matches keeps `[filtered]` as its only message, since a message can quote the value.
 */
function buildErrorBody(errorDto: ErrorDto, statusCode: number, path: string, matcher?: SensitiveFieldMatcher): string {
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
    path,
    errors: getFieldErrors(errorDto, matcher),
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
function getFieldErrors(errorDto: ErrorDto, matcher?: SensitiveFieldMatcher): StoredFieldErrors | undefined {
  const errors = 'errors' in errorDto ? errorDto.errors : (errorDto.ctx as { errors?: unknown } | undefined)?.errors;
  const fieldErrors = Array.isArray(errors) ? fromIssues(errors) : fromConstraints(errors);

  for (const field of Object.keys(fieldErrors)) {
    if (matcher?.match(field)) {
      fieldErrors[field] = { messages: [FILTERED_VALUE] };
    }
  }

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
