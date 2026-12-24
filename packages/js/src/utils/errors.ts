export class NovuError extends Error {
  originalError: Error;

  constructor(message: string, originalError: unknown) {
    super(message);
    this.originalError = originalError as Error;
  }
}

/** Your backend did not grant this subscriber the topic, or Novu refused the grant it gave. */
export class SubscriptionNotAllowedError extends NovuError {
  readonly topicKey: string;

  constructor(topicKey: string, originalError: unknown) {
    super(`Subscribing to the topic ${topicKey} is not allowed`, originalError);
    this.name = 'SubscriptionNotAllowedError';
    this.topicKey = topicKey;
  }
}

/** A request of a subscriber or context that has been replaced since: it was not sent, or its response was dropped. */
export class ReplacedSessionError extends NovuError {
  constructor(message: string) {
    super(message, undefined);
    this.name = 'ReplacedSessionError';
  }
}

/**
 * Nobody is signed in: `novu.signOut()` was called, or the token source answered that nobody is signed in (a token
 * route that answered 401 or 403, a `getToken` that returned `null`). The client stays signed out until
 * `novu.signIn()`.
 */
export class SignedOutError extends NovuError {
  constructor(originalError?: unknown) {
    super('Nobody is signed in, so the request was not sent', originalError);
    this.name = 'SignedOutError';
  }
}

/**
 * The environment requires signed subscriber tokens, and the client signed in with a subscriber hash or no proof.
 * Sign in with `tokenEndpoint` or `getToken`. `isDevelopmentMode` is false when the API does not say.
 */
export class SubscriberTokenRequiredError extends NovuError {
  readonly isDevelopmentMode: boolean;

  constructor(message: string, isDevelopmentMode: boolean, originalError: unknown) {
    super(message, originalError);
    this.name = 'SubscriberTokenRequiredError';
    this.isDevelopmentMode = isDevelopmentMode;
  }
}
