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
