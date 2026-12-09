import { NovuError } from '../utils/errors';

/** The context ids the client asks a token for, by type: `{ tenant: 'acme' }`. */
export type ContextIds = Record<string, string>;

/**
 * What the SDK asks your backend for: a login token (`{}`, or `{ context }` when the client was given a context) or a
 * grant to subscribe to a topic (`{ topicKey }`).
 */
export type TokenRequest = { context?: ContextIds; topicKey?: never } | { topicKey: string; context?: never };

/**
 * Returns a token newly minted by your backend; a cached token fails once it expires. For `{}` or `{ context }` return
 * a subscriber login token, for the requested context if you allow it, or `null` when nobody is signed in: the client
 * then signs out. For `{ topicKey }` return a topic grant (`tokens.create({ topic: topicKey })`), or throw or return
 * `null` to refuse. A thrown error means the token could not be fetched (an outage), not that nobody is signed in.
 */
export type GetToken = (request: TokenRequest) => Promise<string | null>;

export const TOKEN_SOURCE_TIMEOUT_MS = 10_000;

type FetchToken = (request: TokenRequest, signal: AbortSignal) => Promise<string | null>;

export function withTimeout(fetchToken: FetchToken, source: string): GetToken {
  return (request) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new NovuError(`${source} did not answer within ${TOKEN_SOURCE_TIMEOUT_MS / 1000} s`, undefined));
        controller.abort();
      }, TOKEN_SOURCE_TIMEOUT_MS);
    });

    return Promise.race([fetchToken(request, controller.signal), timeout]).finally(() => clearTimeout(timer));
  };
}

const SIGNED_OUT_STATUSES = [401, 403];

export function fromTokenEndpoint(url: string): FetchToken {
  return async (request, signal) => {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal,
      });
    } catch (error) {
      throw new NovuError(`Failed to reach the token endpoint ${url}`, error);
    }

    if (SIGNED_OUT_STATUSES.includes(response.status)) {
      return null;
    }
    if (!response.ok) {
      throw new NovuError(`The token endpoint ${url} answered ${response.status}`, undefined);
    }

    const body = await response.json().catch(() => undefined);
    const token = body?.token;
    if (typeof token !== 'string' || !token) {
      throw new NovuError(`The token endpoint ${url} did not answer with { token }`, body);
    }

    return token;
  };
}
