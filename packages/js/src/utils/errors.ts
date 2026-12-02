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
