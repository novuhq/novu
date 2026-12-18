export enum HttpClientErrorType {
  TIMEOUT = 'TIMEOUT',
  UNSUPPORTED_PROTOCOL = 'UNSUPPORTED_PROTOCOL',
  READ_ERROR = 'READ_ERROR',
  UPLOAD_ERROR = 'UPLOAD_ERROR',
  CACHE_ERROR = 'CACHE_ERROR',
  MAX_REDIRECTS = 'MAX_REDIRECTS',
  PARSE_ERROR = 'PARSE_ERROR',
  HTTP_ERROR = 'HTTP_ERROR',
  NETWORK_ERROR = 'NETWORK_ERROR',
  CERTIFICATE_ERROR = 'CERTIFICATE_ERROR',
  SSRF_BLOCKED = 'SSRF_BLOCKED',
  UNKNOWN = 'UNKNOWN',
}

export class HttpClientError extends Error {
  readonly type: HttpClientErrorType;
  readonly statusCode?: number;
  readonly responseBody?: unknown;
  readonly networkCode?: string;
  readonly cause?: unknown;

  constructor(params: {
    type: HttpClientErrorType;
    message: string;
    statusCode?: number;
    responseBody?: unknown;
    networkCode?: string;
    cause?: unknown;
  }) {
    super(params.message);
    this.cause = params.cause;
    this.name = 'HttpClientError';
    this.type = params.type;
    this.statusCode = params.statusCode;
    this.responseBody = params.responseBody;
    this.networkCode = params.networkCode;
  }
}

export interface HttpRequestOptions {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: Record<string, string>;
  /** Sent as JSON: an object is serialized, a string is JSON text sent byte for byte. */
  body?: unknown;
  timeout?: number;
  responseType?: 'json' | 'text';
  retry?: {
    limit: number;
    statusCodes?: number[];
    errorCodes?: string[];
  };
  rejectUnauthorized?: boolean;
  /**
   * Trust anchors for this request only, replacing the process default store. Meant
   * for Novu-to-Novu calls (see `getNovuServiceCa`). Not supported together with
   * `enforceSsrfProtection`, which follows redirects to arbitrary hosts.
   */
  ca?: string[];
  onRetry?: (params: { attemptCount: number; statusCode?: number; errorCode?: string; delay: number }) => void;
  /**
   * When true, the request is routed through the SSRF-safe outbound HTTP
   * pipeline instead of `got`. This:
   *  - rejects URLs with embedded credentials, non-http/https schemes, and
   *    blocked hostnames;
   *  - resolves DNS per attempt, rejecting any private/reserved IP at
   *    connect time;
   *  - pins the TCP connection to a validated IP while preserving the
   *    original Host/SNI;
   *  - re-validates every redirect target through the same policy and
   *    strips sensitive headers when crossing origins.
   *
   * Required for any request whose destination is user-controlled (webhooks,
   * bridge URLs, reply callbacks). The `retry` and `onRetry` options are
   * honoured on this path too: retries are re-implemented around the SSRF-safe
   * runner (SSRF policy rejections are never retried).
   */
  enforceSsrfProtection?: boolean;
}

export interface HttpResponse<T = unknown> {
  body: T;
  statusCode: number;
  headers: Record<string, string>;
}

export const RETRYABLE_HTTP_CODES: number[] = [
  408, // Request Timeout
  429, // Too Many Requests
  500, // Internal Server Error
  503, // Service Unavailable
  504, // Gateway Timeout
  // https://developers.cloudflare.com/support/troubleshooting/cloudflare-errors/troubleshooting-cloudflare-5xx-errors/
  521, // CloudFlare web server is down
  522, // CloudFlare connection timed out
  524, // CloudFlare a timeout occurred
];

export const RETRYABLE_ERROR_CODES: string[] = [
  'EAI_AGAIN', //    DNS resolution failed, retry
  'ECONNREFUSED', // Connection refused by the server
  'ECONNRESET', //   Connection was forcibly closed by a peer
  'EADDRINUSE', //   Address already in use
  'EPIPE', //        Broken pipe
  'ETIMEDOUT', //    Operation timed out
  'ENOTFOUND', //    DNS lookup failed
  'EHOSTUNREACH', // No route to host
  'ENETUNREACH', //  Network is unreachable
  'BridgeRequestTimeout',
];

export const DEFAULT_TIMEOUT = 5_000;
export const DEFAULT_RETRIES_LIMIT = 3;
