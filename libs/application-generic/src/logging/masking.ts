import { createSensitiveFieldMatcher, FILTERED_VALUE, splitFieldName } from '@novu/shared';

/**
 * Field names whose value never reaches a log line, Sentry or Mixpanel. Matched by words, case ignored, at any depth
 * (see `createSensitiveFieldMatcher`): `email` also catches `Email`, `user_email` and `emailAddress`, but not `emails`,
 * so plurals are listed too. The list is Novu-wide: an organization's own sensitive fields belong to Hide and Filter,
 * not to the logs.
 */
const SENSITIVE_FIELDS = [
  // Personal data of the people Novu's customers notify
  'email',
  'emails',
  'phone',
  'phones',
  'address',
  'addresses',
  'avatar',
  'avatars',
  'firstName',
  'lastName',
  'username',
  'usernames',
  'senderName',
  'organizationName',
  // Attachment names, which often hold a person's name
  'fileName',
  'fileNames',
  // Payment cards
  'credit',
  'debit',
  // Trigger payloads
  'payload',
  'payloads',
  // Credentials, keys and session cookies
  'password',
  'passwords',
  'secret',
  'secrets',
  'token',
  'tokens',
  'apiKey',
  'apiKeys',
  'privateKey',
  'signingKey',
  'signature',
  'hmacHash',
  'subscriberHash',
  'jwt',
  'topicGrant',
  'credential',
  'credentials',
  'authorization',
  'cookie',
  'cookies',
  'webhookUrl',
  'webhookUrls',
];

/**
 * Field names matched whole, because as a word they'd catch too much: a trigger's recipients, a subscriber's custom
 * `data` and a message's content, but not `toDate`, `metadata` or `contentType`.
 */
const WHOLE_NAMES: ReadonlySet<string> = new Set(['to', 'data', 'content', 'subject', 'body', 'html', 'text']);

/**
 * The last word of a field name whose number counts or measures, so it stays: `payloadSize`, `totalTokens`. Any other
 * number under a sensitive name is filtered, since phone and card numbers and one-time codes can be sent as numbers.
 */
const COUNT_WORDS: ReadonlySet<string> = new Set(['count', 'counts', 'size', 'length', 'tokens', 'bytes', 'ms']);

/** Fields Novu fills with a value that is safe to log, though their name matches a word above. */
const SAFE_NAMES: ReadonlySet<string> = new Set(
  [
    // The last four characters of an API key, which tell keys apart without being usable.
    'apiKeyLast4',
    // Why a subscriber token was refused, as a fixed reason.
    'subscriberTokenError',
    // Client IP addresses, which `address` would catch. Whether they're logged is decided apart (NV-9973).
    'remoteAddress',
    'ipAddress',
  ].map(normalizeFieldName)
);

const matcher = createSensitiveFieldMatcher(SENSITIVE_FIELDS);

/** What a field name hides: nothing, every value but a number, or every value. */
type FieldPolicy = 'keep' | 'all-but-numbers' | 'all';

/** The policy of each field name seen: log lines repeat the same few hundred names, and matching costs. */
const fieldPolicies = new Map<string, FieldPolicy>();
const MAX_CACHED_NAMES = 10_000;

/** Objects and arrays deeper than this are replaced whole: walking further could overflow the stack. */
const MAX_DEPTH = 32;

/**
 * How many objects and arrays one logged value is checked through before the rest is replaced whole, so logging a
 * socket or an HTTP client's request can't stall the process.
 */
const MAX_CONTAINERS = 10_000;

const CIRCULAR = '[Circular]';
const NOT_CHECKED = '[Not checked]';

/*
 * Email addresses and phone numbers written into text: a message, an error's message or stack, a URL or any string
 * value, with `@` and `+` sent as such or percent-encoded. A phone number counts only with its `+` and country code,
 * since a run of digits alone is as likely an ID or a timestamp, and only when it stands apart, since base64 holds `+`
 * between letters and digits too. Every part has a length limit, so a long string can't make either pattern backtrack
 * for long.
 */
const EMAIL_IN_TEXT = /[\w.%+-]{1,64}(?:@|%40)[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}/g;
const PHONE_IN_TEXT = /(?<![\w+])(?:\+|%2B)\d[\d ().-]{6,18}\d(?!\w)/gi;
const MASKED_EMAIL = '[email]';
const MASKED_PHONE = '[phone]';

/*
 * The query of a URL written into text, which can hold a credential: Novu's docs tell customers to add
 * `?x-vercel-protection-bypass=<secret>` to their bridge URL, and bridge errors write that URL.
 */
const URL_QUERY_IN_TEXT = /(https?:\/\/[^\s?#`'"<>]{1,2048})\?[^\s#`'"<>]*/gi;
const MASKED_URL_QUERY = '$1?[query]';

/** Fields of an error that hold a code or a status, never customer data. */
const ERROR_CODE_FIELDS = ['code', 'codeName', 'status', 'statusCode', 'errno', 'syscall'];

/** The fields of a Nest `HttpException`'s body that say what went wrong. */
const HTTP_EXCEPTION_RESPONSE_FIELDS = ['message', 'error', 'statusCode', 'code'];

/** The fields of a provider's JSON error response that say what went wrong; the rest can echo the request. */
const PROVIDER_ERROR_RESPONSE_FIELDS = ['error', 'error_description', 'code', 'error_code', 'message', 'description'];

/** How much of a provider's text error response is kept: enough for `channel_not_found` or `invalid_payload`. */
const MAX_RESPONSE_TEXT_LENGTH = 200;

/** Anything a log call can be given. */
export type LoggedValue = string | number | boolean | bigint | symbol | null | undefined | object;

type LoggedRecord = Record<string, LoggedValue>;

type Walk = { containers: number; ancestors: Set<object> };

/**
 * The value as `JSON.stringify` would write it, with customer data replaced, at any depth and inside strings that
 * hold JSON:
 *
 * - A field whose name matches the lists above has its value replaced with `[filtered]`, unless it's a boolean, or
 *   a number that counts or measures.
 * - Email addresses and phone numbers in field names are masked too.
 * - An error keeps only what tells what failed: its type, message, codes and statuses, the method and origin of an
 *   HTTP client's call, the error fields of its response, and its stack. Its request, headers and bodies stay out.
 * - Email addresses, phone numbers and URL queries in any other string are masked.
 *
 * The value itself isn't changed: what changes is copied.
 */
export function redactSensitiveFields(value: LoggedValue): LoggedValue {
  try {
    return redact(value, 0, { containers: 0, ancestors: new Set() });
  } catch {
    // A getter or a `toJSON` that throws: what can't be checked isn't logged.
    return NOT_CHECKED;
  }
}

/** The text with email addresses, phone numbers and the queries of URLs masked. */
export function maskPersonalText(text: string): string {
  if (!text.includes('@') && !text.includes('+') && !text.includes('%') && !text.includes('?')) {
    return text;
  }

  return text
    .replace(URL_QUERY_IN_TEXT, MASKED_URL_QUERY)
    .replace(EMAIL_IN_TEXT, MASKED_EMAIL)
    .replace(PHONE_IN_TEXT, MASKED_PHONE);
}

/*
 * The routes whose path carries a credential: `:token` on the MCP connect redirect and `:deviceCode` on the CLI
 * sign-in. A request is logged before any route matches, so its path is masked by this pattern, the one the New Relic
 * obfuscation in the API Dockerfile uses.
 */
export const CREDENTIAL_PATH = /(\/agents\/mcp\/r\/|\/cli\/device-sessions\/)[^/]+/i;
export const CREDENTIAL_PATH_REPLACEMENT = '$1:secret';
const MAX_URL_LENGTH = 256;

/**
 * A URL Novu was called on, without its query and fragment, with a credential in its path and any email address or
 * phone number masked: `/v1/subscribers/jane@acme.com?x=1` is `/v1/subscribers/[email]`.
 */
export function maskRequestUrl(url: string): string {
  const path = url.split(/[?#]/)[0].replace(CREDENTIAL_PATH, CREDENTIAL_PATH_REPLACEMENT);

  return maskPersonalText(path).slice(0, MAX_URL_LENGTH);
}

/** A URL as `scheme://host[:port]`: the path and query of a call Novu makes can hold a credential or an address. */
export function getUrlOrigin(url: string, base?: string): string | undefined {
  try {
    return new URL(url, base).origin;
  } catch {
    return undefined;
  }
}

function redact(value: LoggedValue, depth: number, walk: Walk): LoggedValue {
  if (typeof value === 'string') {
    return redactString(value, depth, walk);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  walk.containers += 1;
  if (depth >= MAX_DEPTH || walk.containers > MAX_CONTAINERS) {
    return NOT_CHECKED;
  }

  if (walk.ancestors.has(value)) {
    return CIRCULAR;
  }

  walk.ancestors.add(value);
  try {
    // Before `toJSON`, which an Axios error has, and which returns its request config with headers and body.
    if (value instanceof Error) {
      return redactError(value, depth, walk);
    }

    // What `JSON.stringify` writes for a date, an ObjectId or a Mongoose document.
    if (typeof (value as { toJSON?: LoggedValue }).toJSON === 'function') {
      const json = (value as { toJSON: () => LoggedValue }).toJSON();
      const redacted = redact(json, depth + 1, walk);

      return redacted === json ? value : redacted;
    }

    return Array.isArray(value) ? redactArray(value, depth, walk) : redactObject(value, depth, walk);
  } finally {
    walk.ancestors.delete(value);
  }
}

function redactArray(array: LoggedValue[], depth: number, walk: Walk): LoggedValue[] {
  let copy: LoggedValue[] | undefined;
  array.forEach((item, index) => {
    const redacted = redact(item, depth + 1, walk);
    if (redacted !== item) {
      copy ??= [...array];
      copy[index] = redacted;
    }
  });

  return copy ?? array;
}

function redactObject(object: object, depth: number, walk: Walk): object {
  const keys = Object.keys(object);
  const fields: LoggedValue[] = [];
  let copy: object | undefined;
  for (const [index, key] of keys.entries()) {
    // An object keyed by email address or phone number, such as a map of recipients.
    const maskedKey = maskPersonalText(key);
    let field: LoggedValue;
    let redacted: LoggedValue;
    try {
      field = (object as LoggedRecord)[key];
      redacted = isFiltered(key, field) ? FILTERED_VALUE : redact(field, depth + 1, walk);
    } catch {
      // A getter or a `toJSON` that throws: this field isn't logged, the others are.
      redacted = NOT_CHECKED;
    }
    fields.push(field);
    if ((redacted !== field || maskedKey !== key) && !copy) {
      copy = {};
      for (const [earlierIndex, earlierKey] of keys.slice(0, index).entries()) {
        defineField(copy, earlierKey, fields[earlierIndex]);
      }
    }
    if (copy) {
      defineField(copy, maskedKey, redacted);
    }
  }

  return copy ?? object;
}

/** A field's value, or `[Not checked]` when its getter throws. */
export function readField(object: object, key: string): LoggedValue {
  try {
    return (object as LoggedRecord)[key];
  } catch {
    return NOT_CHECKED;
  }
}

/** An own property, so a key such as `__proto__` in parsed JSON stays a key. */
function defineField(object: object, key: string, value: LoggedValue): void {
  Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Whether a field's value is replaced whole for its name. An empty value or a boolean has nothing to hide. */
function isFiltered(key: string, value: LoggedValue): boolean {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return false;
  }

  let policy = fieldPolicies.get(key);
  if (policy === undefined) {
    policy = getFieldPolicy(key);
    if (fieldPolicies.size >= MAX_CACHED_NAMES) {
      fieldPolicies.clear();
    }
    fieldPolicies.set(key, policy);
  }

  if (typeof value === 'number' || typeof value === 'bigint') {
    return policy === 'all';
  }

  return policy !== 'keep';
}

function getFieldPolicy(key: string): FieldPolicy {
  const words = splitFieldName(key);
  const normalized = words.join('');
  if (SAFE_NAMES.has(normalized) || (!WHOLE_NAMES.has(normalized) && matcher.match(key) === undefined)) {
    return 'keep';
  }

  return COUNT_WORDS.has(words[words.length - 1] ?? '') ? 'all-but-numbers' : 'all';
}

/** A field name's words written together, lower-cased: `ip_address` and `ipAddress` are both `ipaddress`. */
function normalizeFieldName(name: string): string {
  return splitFieldName(name).join('');
}

/** A string that holds a JSON object or array, redacted; any other string with its addresses and numbers masked. */
function redactString(value: string, depth: number, walk: Walk): string {
  if (!/^\s*[[{]/.test(value)) {
    return maskPersonalText(value);
  }

  let parsed: LoggedValue;
  try {
    // Trimmed the way the sensitive field matcher trims, so a leading byte order mark parses too.
    parsed = JSON.parse(value.trim());
  } catch {
    return maskPersonalText(value);
  }

  const redacted = redact(parsed, depth + 1, walk);

  return redacted === parsed ? value : JSON.stringify(redacted);
}

/**
 * An error as pino's error serializer writes it, keeping only fields that say what failed. An HTTP client's error
 * (Axios, got) holds the call it made: its headers carry the credentials, its body and the response's body the
 * customer data, and its URL can embed a token, as Slack, Discord and Telegram URLs do.
 */
function redactError(error: Error, depth: number, walk: Walk): LoggedRecord {
  const fields = error as Error & LoggedRecord;
  const redacted: LoggedRecord = {
    type: error.constructor?.name || error.name,
    message: maskPersonalText(getMessageWithCauses(error)),
    ...getHttpCall(fields),
    ...getErrorCodes(fields),
  };

  if (typeof fields.getResponse === 'function') {
    // Called on the error, since a Nest `HttpException` reads its body from `this`.
    const getResponse = fields.getResponse as (this: Error) => LoggedValue;
    redacted.response = redactHttpExceptionBody(() => getResponse.call(error), depth, walk);
  } else {
    const reason = getResponseReason(asRecord(fields.response), depth, walk);
    if (reason !== undefined) {
      redacted.reason = reason;
    }
  }

  if (fields.cause !== undefined) {
    redacted.cause = redact(fields.cause as LoggedValue, depth + 1, walk);
  }

  // The errors an `AggregateError` collected.
  if (Array.isArray(fields.errors)) {
    redacted.errors = redact(fields.errors, depth + 1, walk);
  }

  // Last, so a line cut short by whoever stores it loses the stack rather than what failed.
  redacted.stack = typeof error.stack === 'string' ? maskPersonalText(error.stack) : undefined;

  return redacted;
}

/**
 * What a Nest `HttpException`'s body says went wrong. Its other fields, such as a bridge's error `data`, can echo the
 * request. A body that can't be read is left out alone, keeping the rest of the error.
 */
function redactHttpExceptionBody(getResponse: () => LoggedValue, depth: number, walk: Walk): LoggedValue {
  try {
    const response = getResponse();
    const body = asRecord(response);

    return redact(body ? pickFields(body, HTTP_EXCEPTION_RESPONSE_FIELDS) : response, depth + 1, walk);
  } catch {
    return NOT_CHECKED;
  }
}

/**
 * What the response to an HTTP client's call says went wrong (Axios on `data`, got on `body`): the error fields of a
 * JSON body, or the start of a text body, such as Slack's `channel_not_found`. The rest of a body can echo the request.
 */
function getResponseReason(response: LoggedRecord | undefined, depth: number, walk: Walk): LoggedValue {
  let body = response?.data ?? response?.body;
  if (typeof body === 'string' && /^\s*[[{]/.test(body)) {
    try {
      // JSON read as text, as got gives it: only its error fields, like a parsed body's.
      body = JSON.parse(body.trim()) as LoggedValue;
    } catch {
      // JSON that can't be parsed can't be filtered either.
      return undefined;
    }
  }

  if (typeof body === 'string') {
    // Masked before it's cut, so an address isn't cut in half and missed; cut before that, so a page isn't scanned.
    return maskPersonalText(body.slice(0, MAX_RESPONSE_TEXT_LENGTH * 4)).slice(0, MAX_RESPONSE_TEXT_LENGTH);
  }

  const record = asRecord(body);
  const reason = record && !Buffer.isBuffer(record) ? pickFields(record, PROVIDER_ERROR_RESPONSE_FIELDS) : {};

  return Object.keys(reason).length > 0 ? redact(reason, depth + 1, walk) : undefined;
}

/**
 * The error's message followed by its causes' messages, as pino's error serializer writes it, so the line says why
 * (`Bridge failed: Response code 400 (Bad Request)`). A cause whose message the error already ends with is skipped.
 */
function getMessageWithCauses(error: Error): string {
  let message = String(error.message);
  const seen = new Set<Error>([error]);
  let cause = error.cause;

  while (cause instanceof Error && !seen.has(cause)) {
    seen.add(cause);
    if (cause.message && !message.endsWith(cause.message)) {
      message += `: ${cause.message}`;
    }
    cause = cause.cause;
  }

  return message;
}

function pickFields(record: LoggedRecord, keys: readonly string[]): LoggedRecord {
  return Object.fromEntries(keys.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));
}

/** The codes and statuses an error carries. */
function getErrorCodes(fields: LoggedRecord): LoggedRecord {
  const codes: LoggedRecord = {};
  for (const key of ERROR_CODE_FIELDS) {
    const field = fields[key];
    if (typeof field === 'number') {
      codes[key] = field;
    } else if (typeof field === 'string') {
      codes[key] = maskPersonalText(field);
    }
  }

  return codes;
}

/** The method, origin and response status of the call an HTTP client's error holds: Axios on `config`, got on `options`. */
function getHttpCall(fields: LoggedRecord): LoggedRecord {
  const call = asRecord(fields.config) ?? asRecord(fields.options);
  const url = call?.url;
  const status = asRecord(fields.response)?.status;

  return {
    method: typeof call?.method === 'string' ? call.method.toUpperCase() : undefined,
    origin:
      typeof url === 'string' || url instanceof URL
        ? getUrlOrigin(String(url), typeof call?.baseURL === 'string' ? call.baseURL : undefined)
        : undefined,
    status: typeof status === 'number' ? status : undefined,
  };
}

function asRecord(value: LoggedValue): LoggedRecord | undefined {
  return value !== null && typeof value === 'object' ? (value as LoggedRecord) : undefined;
}
