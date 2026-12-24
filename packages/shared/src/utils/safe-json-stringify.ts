const REDACTED_VALUE = '[Redacted]';

/** Keys whose value is a credential wherever they appear, such as `config.auth` or `config.headers.Authorization`. */
const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|auth|password|passwd|secret|client[-_]?secret|api[-_]?key|x-api-key|(access|refresh|id|auth|bearer)?[-_]?token|private[-_]?key|_header)$/i;

/** Inside a headers object a credential can hide under a provider's own name, such as `X-Postmark-Server-Token`. */
const SENSITIVE_HEADER_PATTERN = /auth|key|secret|token|cookie|signature|password|session/i;

function isRedactedCredential(key: string, value: unknown): boolean {
  return Boolean(key) && SENSITIVE_KEY_PATTERN.test(key) && value !== null && value !== undefined && value !== '';
}

function redactHeaders(headers: object): Record<string, unknown> {
  const redacted: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(headers)) {
    redacted[name] = SENSITIVE_HEADER_PATTERN.test(name) ? REDACTED_VALUE : value;
  }

  return redacted;
}

/**
 * JSON.stringify for unknown errors (e.g. Axios) that may reference sockets or parsers, and may carry the request
 * that failed. Circular references become `[Circular]` instead of throwing, and credentials are redacted: an Axios
 * error's `config` holds the provider's request headers and `auth`, and what this returns is stored in traces that
 * API callers can read.
 * Stack algorithm matches json-stringify-safe so shared non-circular references stay valid.
 */
export function safeJsonStringify(value: unknown): string {
  const stack: unknown[] = [];
  // One redacted copy per headers object, so a headers object seen twice is still caught as circular.
  const redactedHeaders = new WeakMap<object, Record<string, unknown>>();
  const redactHeadersOnce = (headers: object): Record<string, unknown> => {
    const cached = redactedHeaders.get(headers);
    if (cached) {
      return cached;
    }

    const redacted = redactHeaders(headers);
    redactedHeaders.set(headers, redacted);

    return redacted;
  };

  try {
    // biome-ignore lint/plugin: JSON.stringify hands the replacer every value of the error, whatever its shape
    return JSON.stringify(value, function replacer(this: unknown, key: string, innerValue: unknown) {
      if (isRedactedCredential(key, innerValue)) {
        return REDACTED_VALUE;
      }

      if (typeof innerValue !== 'object' || innerValue === null) {
        return innerValue;
      }

      if (key.toLowerCase() === 'headers' && !Array.isArray(innerValue)) {
        innerValue = redactHeadersOnce(innerValue);
      }

      if (stack.length > 0) {
        const thisPos = stack.indexOf(this);
        if (thisPos !== -1) {
          stack.splice(thisPos + 1);
        } else {
          stack.push(this);
        }

        if (stack.includes(innerValue)) {
          return '[Circular]';
        }

        stack.push(innerValue);
      } else {
        stack.push(innerValue);
      }

      return innerValue;
    });
  } catch {
    if (value instanceof Error) {
      return JSON.stringify({ message: value.message, name: value.name });
    }

    return JSON.stringify({ message: String(value) });
  }
}
