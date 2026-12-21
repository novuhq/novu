import { createSensitiveFieldMatcher, FILTERED_VALUE } from '@novu/shared';

/**
 * Personal data of the people Novu's customers notify, and what carries it. Matched by words, case ignored, at any
 * depth (see `createSensitiveFieldMatcher`): `email` also catches `Email`, `user_email` and `emailAddress`, but not
 * `emails`, so plurals are listed too. The lists are Novu-wide: an organization's own sensitive fields belong to Hide
 * and Filter, not to the logs.
 */
const PERSONAL_FIELDS = [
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
];

/**
 * Field names matched whole, case ignored, because as a word they'd catch too much: `to`, a trigger's recipients, but
 * not `toDate` or `timeToLiveMs`.
 */
const WHOLE_NAME_FIELDS: ReadonlySet<string> = new Set(['to']);

/** Credentials, keys and session cookies. No secret is a number or a boolean, so those stay: `totalTokens: 1200`. */
const SECRET_FIELDS = [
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

/** Fields Novu fills with a value that is safe to log, though their name matches a word above. */
const SAFE_FIELDS: ReadonlySet<string> = new Set([
  // The last four characters of an API key, which tell keys apart without being usable.
  'apiKeyLast4',
  // Why a subscriber token was refused, as a fixed reason.
  'subscriberTokenError',
  // Client IP addresses, which `address` would catch. Whether they're logged is decided apart (NV-9973).
  'remoteAddress',
  'ipAddress',
]);

const personalMatcher = createSensitiveFieldMatcher(PERSONAL_FIELDS);
const secretMatcher = createSensitiveFieldMatcher(SECRET_FIELDS);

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
 * value. A phone number counts only with its `+` and country code, since a run of digits alone is as likely an ID or a
 * timestamp. Every part has a length limit, so a long string can't make either pattern backtrack for long.
 */
const EMAIL_IN_TEXT = /[\w.%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}/g;
const PHONE_IN_TEXT = /\+\d[\d ().-]{6,18}\d/g;
const MASKED_EMAIL = '[email]';
const MASKED_PHONE = '[phone]';

/** Fields of an error that hold a code or a status, never customer data. */
const ERROR_CODE_FIELDS = ['code', 'codeName', 'status', 'statusCode', 'errno', 'syscall'];

/** The fields of a Nest `HttpException`'s body that say what went wrong. */
const HTTP_EXCEPTION_RESPONSE_FIELDS = ['message', 'error', 'statusCode', 'code'];

/** Anything a log call can be given. */
export type LoggedValue = string | number | boolean | bigint | symbol | null | undefined | object;

type LoggedRecord = Record<string, LoggedValue>;

type Walk = { containers: number; ancestors: Set<object> };

/**
 * The value as `JSON.stringify` would write it, with customer data replaced, at any depth and inside strings that
 * hold JSON:
 *
 * - A key that matches the lists above has its value replaced with `[filtered]`, except a boolean, and a number under
 *   a secret's name.
 * - An error keeps only what tells what failed: its type, message, stack, codes and statuses, and for an HTTP client's
 *   error the method and the origin it called. Its request, headers and bodies stay out.
 * - Email addresses and phone numbers in any other string are masked.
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

/**
 * A pino log call's arguments with email addresses and phone numbers masked in its message, which no formatter sees,
 * and the values its message interpolates (`%s`, `%o`) redacted. An error logged without a message gives the line its
 * message, so that message is added, masked. For pino's `hooks.logMethod`.
 */
export function maskLogArguments(args: LoggedValue[]): LoggedValue[] {
  const masked = args.map((arg, index) => {
    if (typeof arg === 'string') {
      return maskPersonalText(arg);
    }

    return index === 0 ? arg : redactSensitiveFields(arg);
  });

  const [first] = args;
  const error = first instanceof Error ? first : (first as { err?: LoggedValue } | null | undefined)?.err;
  if (args.length === 1 && error instanceof Error) {
    masked.push(maskPersonalText(String(error.message)));
  }

  return masked;
}

/** The text with email addresses and phone numbers masked. */
export function maskPersonalText(text: string): string {
  if (!text.includes('@') && !text.includes('+')) {
    return text;
  }

  return text.replace(EMAIL_IN_TEXT, MASKED_EMAIL).replace(PHONE_IN_TEXT, MASKED_PHONE);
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
  const copy = {};
  let changed = false;
  for (const [key, field] of Object.entries(object) as [string, LoggedValue][]) {
    const redacted = isFiltered(key, field) ? FILTERED_VALUE : redact(field, depth + 1, walk);
    changed ||= redacted !== field;
    // An own property, so a key such as `__proto__` in parsed JSON stays a key.
    Object.defineProperty(copy, key, { value: redacted, enumerable: true, writable: true, configurable: true });
  }

  return changed ? copy : object;
}

/** Whether a field's value is replaced whole for its name. An empty value has nothing to hide, nor does a boolean. */
function isFiltered(key: string, value: LoggedValue): boolean {
  if (value === null || value === undefined || typeof value === 'boolean' || SAFE_FIELDS.has(key)) {
    return false;
  }

  if (secretMatcher.match(key)) {
    return typeof value !== 'number';
  }

  return WHOLE_NAME_FIELDS.has(key.toLowerCase()) || personalMatcher.match(key) !== undefined;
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

  // A Nest `HttpException`: what its body says went wrong. Other fields of the body, such as a bridge's error `data`,
  // can echo the request.
  if (typeof fields.getResponse === 'function') {
    const response = (fields.getResponse as () => LoggedValue)();
    const body = asRecord(response);
    redacted.response = redact(body ? pickFields(body, HTTP_EXCEPTION_RESPONSE_FIELDS) : response, depth + 1, walk);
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
