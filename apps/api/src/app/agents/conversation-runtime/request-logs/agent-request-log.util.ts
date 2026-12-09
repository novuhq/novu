import { STATUS_CODES } from 'node:http';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { PlatformApiOutcome } from '../platform-events/platform-api/platform-api.strategies';

/** Each body kept on an agent request row (webhook payload, platform API request and response) is cut to this. */
export const AGENT_LOG_BODY_MAX_BYTES = 64 * 1024;

export const AGENT_LOG_TRUNCATION_MARKER = '…[truncated by Novu: larger than 64 KB]';

const REDACTED = '[redacted]';

/**
 * Keys whose values are credentials wherever they appear in a payload: Slack still sends its legacy verification
 * `token` in slash commands and interaction payloads, and a platform API body may carry a `token` argument.
 */
const SECRET_KEYS: ReadonlySet<string> = new Set([
  'token',
  'access_token',
  'refresh_token',
  'bot_token',
  'client_secret',
  'signing_secret',
  'authorization',
  'password',
  'secret',
  // Slack interactions and slash commands: whoever holds it can post replies without another credential.
  'response_url',
]);

/** Status of an agent webhook row: what Novu did with the event, not what it answered the platform. */
export const AGENT_WEBHOOK_STATUS = {
  /** Delivered to the bridge or handed to the agent runtime. */
  HANDLED: 200,
  /** Novu could not act on it because of the agent's or integration's setup. */
  MISCONFIGURED: 422,
  /** The customer's bridge failed or timed out. */
  BRIDGE_FAILED: 502,
} as const;

/** Status of a platform API proxy row when the platform's answer is worse than Novu's own. */
export const PLATFORM_API_LOG_STATUS = {
  /** The platform answered but refused the call (Slack `ok: false`). */
  PLATFORM_REJECTED: 424,
  RATE_LIMITED: 429,
  /** The platform answered 5xx or did not answer in time. */
  PLATFORM_UNAVAILABLE: 502,
} as const;

const RATE_LIMIT_ERRORS: ReadonlySet<string> = new Set(['ratelimited', 'rate_limited']);

/**
 * The status a platform API proxy row is listed with. The proxy answers the caller 200 with the platform's answer
 * inside, so the row takes the platform's outcome when it is a failure; otherwise Novu's own status.
 */
export function platformApiLogStatus(input: {
  novuStatus: number;
  platformStatus?: number;
  outcome?: PlatformApiOutcome;
  timedOut?: boolean;
}): number {
  const { novuStatus, platformStatus, outcome, timedOut } = input;

  if (timedOut) {
    return PLATFORM_API_LOG_STATUS.PLATFORM_UNAVAILABLE;
  }

  if (platformStatus === 429 || (outcome?.error && RATE_LIMIT_ERRORS.has(outcome.error))) {
    return PLATFORM_API_LOG_STATUS.RATE_LIMITED;
  }

  if (platformStatus !== undefined && platformStatus >= 500) {
    return PLATFORM_API_LOG_STATUS.PLATFORM_UNAVAILABLE;
  }

  if (outcome?.ok === false) {
    return PLATFORM_API_LOG_STATUS.PLATFORM_REJECTED;
  }

  return novuStatus;
}

/** A cut through a multi-byte character decodes to up to three U+FFFD at the end; drop them. */
function dropTrailingReplacementChars(text: string): string {
  let end = text.length;
  while (end > 0 && text.length - end < 3 && text[end - 1] === '\ufffd') {
    end -= 1;
  }

  return text.slice(0, end);
}

/** `body` cut to at most `maxBytes` UTF-8 bytes, ending with a marker when it was cut. */
export function capLogBody(body: string, maxBytes = AGENT_LOG_BODY_MAX_BYTES): string {
  if (Buffer.byteLength(body) <= maxBytes) {
    return body;
  }

  const room = Math.max(0, maxBytes - Buffer.byteLength(AGENT_LOG_TRUNCATION_MARKER));
  const kept = dropTrailingReplacementChars(Buffer.from(body).subarray(0, room).toString('utf8'));

  return `${kept}${AGENT_LOG_TRUNCATION_MARKER}`;
}

/** JSON with credential fields blanked at any depth. */
function redactedJson(value: unknown): string {
  return JSON.stringify(value, (key, item) => (SECRET_KEYS.has(key.toLowerCase()) ? REDACTED : item)) ?? '';
}

/** Parses text that looks like a JSON object or array; anything else gives undefined. */
function parseJsonObject(text: string): object | undefined {
  if (!text.startsWith('{') && !text.startsWith('[')) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(text);

    return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** A form field that holds JSON (Slack's interaction `payload`) is kept as an object, so its secrets are found too. */
function formToObject(text: string): Record<string, unknown> {
  return Object.fromEntries(
    [...new URLSearchParams(text)].map(([key, value]) => [key, parseJsonObject(value.trim()) ?? value])
  );
}

// Field by field, so the check stays linear on any input.
function looksLikeForm(text: string): boolean {
  return text.split('&').every((field) => /^[\w.%-]+=\S*$/.test(field));
}

/**
 * A request or response body as an agent request row keeps it: JSON with credential fields redacted (form bodies
 * become a JSON object of their fields), capped at 64 KB. Anything else is kept as text, capped.
 */
export function toLogBody(body: unknown, maxBytes = AGENT_LOG_BODY_MAX_BYTES): string {
  if (body === undefined || body === null || body === '') {
    return '';
  }

  if (Buffer.isBuffer(body)) {
    return toLogBody(body.toString('utf8'), maxBytes);
  }

  if (typeof body !== 'string') {
    return capLogBody(redactedJson(body), maxBytes);
  }

  const trimmed = body.trim();
  const json = parseJsonObject(trimmed);
  if (json !== undefined) {
    return capLogBody(redactedJson(json), maxBytes);
  }

  if (looksLikeForm(trimmed)) {
    return capLogBody(redactedJson(formToObject(trimmed)), maxBytes);
  }

  return capLogBody(body, maxBytes);
}

/** The label an agent request row shows as its path: `slack · link_shared`, `slack · chat.unfurl`. */
export function agentLogPath(platform: string | undefined, what: string | undefined): string {
  return `${platform || 'unknown'} · ${what || 'unknown'}`;
}

/** Ids from platforms and SDK headers are only kept when they look like ids. */
// At most 100 characters, the longest transactionId the API Logs filter accepts.
const ID_PATTERN = /^[A-Za-z0-9_:.@=+-]{1,100}$/;

export function sanitizeLogId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return typeof value === 'string' && ID_PATTERN.test(value) ? value : undefined;
}

/** Novu's own error as the row keeps it: the message for a 4xx, only the status's name for a 5xx. */
export function toNovuErrorBody(err: unknown): { statusCode: number; message: unknown } {
  const statusCode = err instanceof HttpException ? err.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

  if (statusCode >= 500 || !(err instanceof HttpException)) {
    return { statusCode, message: STATUS_CODES[statusCode] ?? STATUS_CODES[500] };
  }

  const response = err.getResponse();
  const message =
    typeof response === 'object' && response !== null ? (response as { message?: unknown }).message : response;

  return { statusCode, message: message ?? err.message };
}
