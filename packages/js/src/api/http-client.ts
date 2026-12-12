import { ReplacedSessionError, type SignedOutError, SubscriberTokenRequiredError } from '../utils/errors';

export type HttpClientOptions = {
  apiVersion?: string;
  apiUrl?: string;
  headers?: Record<string, string>;
};

export type SessionRefresher = (staleToken?: string) => Promise<string | undefined>;

export type SubscriberTokenRefusal = { message: string; isDevelopmentMode: boolean | undefined; cause: HttpError };

export type SessionGuard = {
  tokenForRequest: (currentToken: string | undefined) => Promise<string | undefined>;
  refresh: SessionRefresher;
  isCurrentToken: (token: string) => boolean;
  sessionFailure: SignedOutError | SubscriberTokenRequiredError | undefined;
  refuse: (refusal: SubscriberTokenRefusal, token: string) => SubscriberTokenRequiredError;
  retrySignIn: () => boolean;
};

export type HttpRequestOptions = RequestInit & {
  /**
   * Do not refresh the session before sending, nor retry when the request answers 401.
   * Set for the session request itself, which would otherwise wait on its own refresh.
   */
  skipSessionRefresh?: boolean;
  /**
   * Send the request as the session this token belongs to (renewed if needed), or not at all if another subscriber
   * or context has signed in since. Defaults to the current session.
   */
  sessionToken?: string;
};

export class HttpError extends Error {
  status: number;
  body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export const DEFAULT_API_VERSION = 'v1';
const DEFAULT_CLIENT_VERSION = `${PACKAGE_NAME}@${PACKAGE_VERSION}`;

export class HttpClient {
  // Environment variable for local development that overrides the default API endpoint without affecting the Inbox DX
  private DEFAULT_BACKEND_URL =
    (typeof window !== 'undefined' &&
      (window as Window & { NOVU_LOCAL_BACKEND_URL?: string }).NOVU_LOCAL_BACKEND_URL) ||
    'https://api.novu.co';

  private apiUrl: string;
  private apiVersion: string;
  private headers: Record<string, string>;
  private session?: SessionGuard;

  constructor(options: HttpClientOptions = {}) {
    const { apiVersion = DEFAULT_API_VERSION, apiUrl = this.DEFAULT_BACKEND_URL, headers = {} } = options || {};
    this.apiVersion = apiVersion;
    this.apiUrl = `${apiUrl}/${apiVersion}`;
    this.headers = {
      'Novu-API-Version': NOVU_API_VERSION,
      'Novu-Client-Version': DEFAULT_CLIENT_VERSION,
      'Content-Type': 'application/json',
      ...headers,
    };
  }

  get sessionToken(): string | undefined {
    return this.headers.Authorization?.replace(/^Bearer /, '');
  }

  setAuthorizationToken(token: string | undefined) {
    if (token === undefined) {
      delete this.headers.Authorization;
    } else {
      this.headers.Authorization = `Bearer ${token}`;
    }
  }

  setSession(session: SessionGuard) {
    this.session = session;
  }

  get sessionFailure(): SignedOutError | SubscriberTokenRequiredError | undefined {
    return this.session?.sessionFailure;
  }

  retrySignIn(): boolean {
    return this.session?.retrySignIn() ?? false;
  }

  setKeylessHeader(identifier?: string) {
    const keylessAppIdentifier =
      identifier ||
      (typeof window !== 'undefined' && window.localStorage?.getItem('novu_keyless_application_identifier'));

    if (!keylessAppIdentifier || !keylessAppIdentifier.startsWith('pk_keyless_')) {
      return;
    }

    this.headers['Novu-Application-Identifier'] = keylessAppIdentifier;
  }

  setHeaders(headers: Record<string, string>) {
    this.headers = {
      ...this.headers,
      ...headers,
    };
  }

  async get<T>(path: string, searchParams?: URLSearchParams, unwrapEnvelope = true) {
    return this.doFetch<T>({
      path,
      searchParams,
      options: {
        method: 'GET',
      },
      unwrapEnvelope,
    });
  }

  async post<T>(path: string, body?: unknown, options?: HttpRequestOptions) {
    return this.doFetch<T>({
      path,
      options: {
        method: 'POST',
        body,
        headers: options?.headers,
      },
      allowSessionRefresh: !options?.skipSessionRefresh,
      sessionToken: options?.sessionToken,
    });
  }

  async patch<T>(path: string, body?: unknown) {
    return this.doFetch<T>({
      path,
      options: {
        method: 'PATCH',
        body,
      },
    });
  }

  async delete<T>(path: string, body?: unknown) {
    return this.doFetch<T>({
      path,
      options: {
        method: 'DELETE',
        body,
      },
    });
  }

  private async doFetch<T>({
    path,
    searchParams,
    options,
    unwrapEnvelope = true,
    allowSessionRefresh = true,
    retryToken,
    sessionToken = this.sessionToken,
  }: {
    path: string;
    searchParams?: URLSearchParams;
    options?: Omit<RequestInit, 'body'> & { body?: unknown };
    unwrapEnvelope?: boolean;
    allowSessionRefresh?: boolean;
    retryToken?: string;
    sessionToken?: string;
  }): Promise<T> {
    const fullUrl = combineUrl(this.apiUrl, path, searchParams ? `?${searchParams.toString()}` : '');
    const isRetry = retryToken !== undefined;
    const token =
      allowSessionRefresh && !isRetry && this.session
        ? await this.session.tokenForRequest(sessionToken)
        : (retryToken ?? sessionToken);
    const headers: Record<string, string> = {
      ...this.headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...((options?.headers as Record<string, string>) || {}),
    };
    const reqInit = {
      method: options?.method || 'GET',
      headers,
      body: options?.body ? JSON.stringify(options.body) : undefined,
    };

    const response = await fetch(fullUrl, reqInit);
    const errorData = response.ok ? undefined : await response.json();

    if (response.status === 401 && allowSessionRefresh && !isRetry && !isSubscriberTokenRefusal(errorData)) {
      const renewedToken = await this.refreshSessionAfter401(headers.Authorization);
      if (renewedToken) {
        return this.doFetch<T>({ path, searchParams, options, unwrapEnvelope, retryToken: renewedToken });
      }
    }

    // The subscriber or context can change until the body has been read; a response for the replaced one is dropped
    const dropIfReplaced = () => {
      if (allowSessionRefresh && token && this.session && !this.session.isCurrentToken(token)) {
        const failure = this.session.sessionFailure;
        if (failure) {
          throw failure;
        }
        throw new ReplacedSessionError(
          'The subscriber or context changed while the request was running, so its response was dropped'
        );
      }
    };

    if (!response.ok) {
      dropIfReplaced();
      throw this.failure(response.status, errorData, allowSessionRefresh ? token : undefined);
    }
    if (response.status === 204) {
      dropIfReplaced();

      return undefined as T;
    }

    const res = await response.json();
    dropIfReplaced();

    return (unwrapEnvelope ? res.data : res) as T;
  }

  private failure(status: number, body: { message?: unknown }, sessionToken: string | undefined): Error {
    const error = new HttpError(
      `${this.headers['Novu-Client-Version']} error. Status: ${status}, Message: ${body.message}`,
      status,
      body
    );
    if (!isSubscriberTokenRefusal(body)) {
      return error;
    }
    explainRefusal(body.message);
    const refusal = { message: body.message, isDevelopmentMode: body.isDevelopmentMode, cause: error };
    if (sessionToken && this.session) {
      return this.session.refuse(refusal, sessionToken);
    }

    return new SubscriberTokenRequiredError(refusal.message, refusal.isDevelopmentMode === true, error);
  }

  private async refreshSessionAfter401(sentAuthorization: string | undefined): Promise<string | undefined> {
    if (!sentAuthorization || !this.session) {
      return undefined;
    }

    /*
     * The session decides whether a retry is safe: it renews only a token of the current subscriber and context.
     * After `changeSubscriber` or `changeContext` the request belongs to the previous one and must not be resent
     * with the new token, which would apply it to the new subscriber.
     */
    const sentToken = sentAuthorization.replace(/^Bearer /, '');
    try {
      return await this.session.refresh(sentToken);
    } catch {
      return undefined;
    }
  }
}

const explainedRefusals = new Set<string>();

const isSubscriberTokenRefusal = (
  body: unknown
): body is { error: 'subscriber_token_required'; message: string; isDevelopmentMode?: boolean } =>
  body instanceof Object &&
  'error' in body &&
  body.error === 'subscriber_token_required' &&
  'message' in body &&
  typeof body.message === 'string';

function explainRefusal(message: string): void {
  if (!explainedRefusals.has(message)) {
    explainedRefusals.add(message);
    console.error(`[Novu] Inbox session refused. ${message}`);
  }
}

function combineUrl(...args: string[]): string {
  return (
    args
      .reduce<string[]>((acc, part) => {
        if (part) {
          /*
           * 1. Replace multiple slashes with a single slash unless they are part of a protocol (http:, https:)
           * 2. Remove leading and trailing slashes
           */
          acc.push(part.replace(/(?<!https?:)\/+/g, '/').replace(/^\/+|\/+$/g, ''));
        }

        return acc;
      }, [])
      .join('/')
      // For search params, replace /foo/?bar=42 with /foo?bar=42
      .replace(/\/\?/, '?')
  );
}
