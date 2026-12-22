// Loads no pino: inbound mail imports it through its build path, and Sentry's setup loads `masking` before pino.
import { type LoggedValue, maskPersonalText, maskRequestUrl, readField, redactSensitiveFields } from './masking';

type LoggedRecord = Record<string, LoggedValue>;

/** Keys pino serializes. The log formatter leaves them to their serializers. */
const SERIALIZED_KEYS = ['req', 'res', 'err'];

/**
 * A logged object or a logger's bindings without customer data. Pino runs this before its serializers, so the
 * serialized keys are left to them: a raw request or error isn't what ends up on the line.
 */
export function redactLoggedObject(object: LoggedRecord): LoggedRecord {
  try {
    const rest: LoggedRecord = {};
    const serialized: LoggedRecord = {};
    // Read one by one, so a getter that throws costs its own field only.
    for (const key of Object.keys(object)) {
      (SERIALIZED_KEYS.includes(key) ? serialized : rest)[key] = readField(object, key);
    }

    const redacted = redactSensitiveFields(rest);

    // What couldn't be checked at all is left off the line.
    return typeof redacted === 'object' ? { ...redacted, ...serialized } : serialized;
  } catch {
    // An object whose fields can't even be listed: the line keeps its message.
    return {};
  }
}

/**
 * What a request adds to every line logged while handling it: enough to tell requests apart. The query, the params and
 * the headers stay out. The API's access line writes the query values the API defines, once per request.
 */
function serializeRequest(request: LoggedRecord): LoggedRecord {
  const url = typeof request.originalUrl === 'string' ? request.originalUrl : request.url;

  return {
    id: typeof request.id === 'string' || typeof request.id === 'number' ? request.id : undefined,
    method: request.method,
    url: typeof url === 'string' ? maskRequestUrl(url) : undefined,
  };
}

/** The response's status. Its headers stay out: they set cookies. */
function serializeResponse(response: LoggedRecord): LoggedRecord {
  return { statusCode: response.statusCode };
}

/**
 * A log call's arguments with the objects after the first redacted: pino writes them into the message (`%o`, `%j`, or
 * an object given as the message) before any formatter or serializer runs, and the `msg` serializer only masks text.
 * The first is the logged object, which the formatter redacts, or the message.
 */
function redactMessageValues(args: LoggedValue[]): LoggedValue[] {
  let redacted: LoggedValue[] | undefined;
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (typeof arg === 'object' && arg !== null) {
      redacted ??= [...args];
      redacted[index] = redactSensitiveFields(arg);
    }
  }

  return redacted ?? args;
}

/**
 * Pino options that keep customer data off every line: the logged object, the request, response and error pino
 * serializes, the objects a message interpolates, and the message, which pino serializes after interpolating its
 * values and after taking an error's message as the line's. The serializers expect raw values, so a logger built by
 * pino-http needs `wrapSerializers: false`. Fields bound to a child logger skip all of these: see `redactBindings`.
 */
export const REDACTING_PINO_OPTIONS = {
  hooks: {
    logMethod(this: unknown, args: LoggedValue[], method: { apply(thisArg: unknown, args: LoggedValue[]): void }) {
      method.apply(this, redactMessageValues(args));
    },
  },
  formatters: { log: (object: Record<string, unknown>) => redactLoggedObject(object as LoggedRecord) },
  serializers: {
    req: serializeRequest,
    res: serializeResponse,
    err: (error: LoggedValue) => redactSensitiveFields(error),
    msg: (message: LoggedValue) => (typeof message === 'string' ? maskPersonalText(message) : message),
  },
};
