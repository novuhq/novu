import { InboxService } from './api';
import { NovuEventEmitter } from './event-emitter';
import { Result, Session } from './types';
import { NovuError, SignedOutError, SubscriberTokenRequiredError } from './utils/errors';

interface CallQueueItem {
  fn: () => Promise<unknown>;
  resolve(value: unknown): void;
  reject: (reason?: unknown) => void;
}

const sessionFailure = (error: unknown) => {
  if (error instanceof SubscriberTokenRequiredError) {
    return error;
  }

  return new NovuError(
    error instanceof SignedOutError ? error.message : 'Failed to initialize session, please contact the support',
    error
  );
};

const unwrapRefusal = <R extends { error?: unknown } | undefined>(result: R): R =>
  result?.error instanceof NovuError && result.error.originalError instanceof SubscriberTokenRequiredError
    ? { ...result, error: result.error.originalError }
    : result;

export class BaseModule {
  _inboxService: InboxService;
  _emitter: NovuEventEmitter;
  #callsQueue: CallQueueItem[] = [];
  #sessionError: unknown;

  constructor({
    inboxServiceInstance,
    eventEmitterInstance,
  }: {
    inboxServiceInstance: InboxService;
    eventEmitterInstance: NovuEventEmitter;
  }) {
    this._emitter = eventEmitterInstance;
    this._inboxService = inboxServiceInstance;
    this._emitter.on('session.initialize.resolved', ({ error, data }) => {
      if (data) {
        this.onSessionSuccess(data);
        this.#callsQueue.forEach(async ({ fn, resolve }) => {
          resolve(unwrapRefusal((await fn()) as { error?: unknown } | undefined));
        });
        this.#callsQueue = [];
      } else if (error) {
        this.#sessionError = error;
        this.#callsQueue.forEach(({ resolve }) => {
          resolve({ error: sessionFailure(error) });
        });
        this.#callsQueue = [];
      }
    });
  }

  protected onSessionSuccess(_: Session): void {}

  async callWithSession<T, E = NovuError>(fn: () => Result<T, E>): Result<T, E> {
    if (this._inboxService.isSessionInitialized) {
      return unwrapRefusal(await fn());
    }

    this.#sessionError ??= this._inboxService.sessionFailure;
    if (this.#sessionError && this._inboxService.retrySignIn()) {
      this.#sessionError = undefined;
    }

    if (this.#sessionError) {
      return Promise.resolve({ error: sessionFailure(this.#sessionError) }) as Result<T, E>;
    }

    return new Promise((resolve, reject) => {
      this.#callsQueue.push({ fn, resolve, reject });
    });
  }
}
