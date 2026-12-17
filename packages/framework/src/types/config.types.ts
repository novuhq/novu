/**
 * A minimal logger interface used for all of the framework's internal logging
 * (workflow discovery, execution and bridge error reporting).
 *
 * The methods (`info`/`warn`/`error`) are chosen so that both the global
 * `console` and common structured loggers (pino, winston, ...) satisfy this
 * interface directly, with no adapter. The global `console` is the default;
 * provide your own to route Novu's internal logs wherever the rest of your
 * application logs go.
 */
export type Logger = {
  info: typeof console.info;
  warn: typeof console.warn;
  error: typeof console.error;
};

export type ClientOptions = {
  /**
   * Use Novu Cloud US (https://api.novu.co) or EU deployment (https://eu.api.novu.co). Defaults to US.
   */
  apiUrl?: string;

  /**
   * Specify your Novu secret key, to secure the Bridge Endpoint, and Novu API communication.
   * Novu communicates securely with your endpoint using a signed HMAC header,
   * ensuring that only trusted requests from Novu are actioned by your Bridge API.
   * The secret key is used to sign the HMAC header.
   */
  secretKey?: string;

  /**
   * Extra secret keys that may verify `novu-signature` during a rolling rotation.
   *
   * Novu includes one `v1` signature per active environment key. `secretKey` is
   * always accepted as well. A bridge configured with any one of those keys
   * accepts the request.
   */
  secretKeys?: string[];

  /**
   * Explicitly use HMAC signature verification.
   * Setting this to `false` will enable Novu to communicate with your Bridge API
   * without requiring a valid HMAC signature.
   * This is useful for local development and testing.
   *
   * In production you must specify an `secretKey` and set this to `true`.
   *
   * Defaults to true.
   */
  strictAuthentication?: boolean;

  /**
   * Accept only `novu-signature` v2, which binds the method, the query parameters Novu set, the raw body and the
   * timestamp. With it off, a header that carries only `v1` (sent by Novu versions before v2) is still accepted, so
   * someone who captured a header could strip its `v2` and replay the `v1` against another action or workflow
   * within the 5 minute window. Turn it on once your Novu sends v2 (Novu Cloud does).
   *
   * Has no effect when `strictAuthentication` is `false`.
   *
   * Defaults to `process.env.NOVU_REQUIRE_SIGNATURE_V2 === 'true'`, else `false`.
   */
  requireSignatureV2?: boolean;

  /**
   * Enable verbose logging for workflow discovery and execution.
   * When set to `false`, discovery and execution logs will be suppressed.
   * Defaults to `true` in development, `false` in production.
   */
  verbose?: boolean;

  /**
   * A custom logger used for all of the framework's internal logging
   * (workflow discovery, execution and bridge error reporting).
   *
   * Defaults to the global `console`. Provide your own logger to route Novu's
   * internal logs through your application's structured logger.
   *
   * Note: `verbose` still controls *whether* discovery and execution logs are
   * emitted; `logger` only controls *where* all logs are written. Bridge errors
   * (HTTP status >= 500) are always logged via this logger, regardless of
   * `verbose`.
   */
  logger?: Logger;
};
