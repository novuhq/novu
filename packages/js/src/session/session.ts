import type { InboxService } from '../api';
import { HttpError, type SubscriberTokenRefusal } from '../api/http-client';
import { NovuEventEmitter } from '../event-emitter';
import type { DefaultSchedule, Session as SessionResponse } from '../types';
import { buildContextKey } from '../utils/build-context-key';
import {
  NovuError,
  ReplacedSessionError,
  SignedOutError,
  SubscriberTokenRequiredError,
  SubscriptionNotAllowedError,
} from '../utils/errors';
import { isBrowser } from '../utils/is-browser';
import { decodeJwtHeader, decodeJwtPayload, EXPIRY_SKEW_MS, getJwtExpiresAt, isJwtExpired } from '../utils/jwt';
import {
  isSameIdentity,
  type SessionIdentity,
  type SubscriberIdentity,
  type TokenIdentity,
  warnOnce,
} from './identity';
import type { InitializeSessionArgs } from './types';

type TokenSessionClaims = {
  subscriberId: string | undefined;
  renewAt: number | undefined;
  serverExpiresAtMs: number;
};

/**
 * How long a token source is left alone after getting a token failed with an outage. Requests made meanwhile fail at
 * once instead of each calling the customer's token endpoint again. 10 s matches socket.io's longest reconnect delay,
 * so a dead endpoint sees about one call per tab every 10 s.
 */
export const RENEWAL_COOLDOWN_MS = 10_000;

const TOPIC_GRANT_TYP = 'novu-subscriber-topic-grant+jwt';

/** Who the client was last signed in as. A sign-in after `dropped` counts as a change, the same subscriber included. */
type SignedInAs =
  | { kind: 'never' }
  | { kind: 'dropped' }
  | { kind: 'signedIn'; subscriberId: string | undefined; contextKey: string };

export type SessionState =
  | { kind: 'signingIn' }
  | { kind: 'active' }
  | { kind: 'unavailable'; error: unknown }
  | { kind: 'refused'; error: SubscriberTokenRequiredError }
  | { kind: 'signedOut' };

type SessionStatus =
  | { kind: 'active' }
  | { kind: 'unavailable'; failedAt: number; error: unknown }
  | { kind: 'refused'; error: SubscriberTokenRequiredError }
  | { kind: 'signedOut' };

function renewalTime({
  serverNow,
  expiresAt,
  extendsPrevious,
}: {
  serverNow: number;
  expiresAt: number;
  extendsPrevious: boolean;
}): number | undefined {
  if (serverNow >= expiresAt) {
    return undefined;
  }
  if (!extendsPrevious) {
    return expiresAt;
  }

  return expiresAt - Math.min(EXPIRY_SKEW_MS, (expiresAt - serverNow) / 2);
}

export class Session {
  #emitter: NovuEventEmitter;
  #inboxService: InboxService;
  #identity: SessionIdentity;
  #defaultSchedule: DefaultSchedule | undefined;
  #initialToken: string | undefined;
  #inFlight: Promise<string | undefined> | undefined;
  /** What the server returned for the current subscriber and context; cleared when either changes. */
  #session: SessionResponse | undefined;
  #claims: TokenSessionClaims | undefined;
  /** Every token issued for the current subscriber and context; cleared when either changes. */
  #tokens = new Set<string>();
  #signedInAs: SignedInAs = { kind: 'never' };
  #status: SessionStatus = { kind: 'active' };
  #onSubscriberChange: () => void;
  #onDrop: () => void;
  /** Counts the app's signOut() calls, so a signIn() waiting on a request can tell them from a refusal. */
  #signOuts = 0;

  constructor(
    {
      identity,
      defaultSchedule,
      onSubscriberChange,
      onDrop,
    }: {
      identity: SessionIdentity;
      defaultSchedule?: DefaultSchedule;
      /**
       * Called when a session signed in another subscriber or context than the one before it, whether through
       * `changeIdentity` or a renewal, before `session.initialize.resolved` reaches any listener.
       */
      onSubscriberChange: () => void;
      onDrop: () => void;
    },
    inboxServiceInstance: InboxService,
    eventEmitterInstance: NovuEventEmitter
  ) {
    this.#emitter = eventEmitterInstance;
    this.#inboxService = inboxServiceInstance;
    this.#identity = identity;
    this.#defaultSchedule = defaultSchedule;
    this.#onSubscriberChange = onSubscriberChange;
    this.#onDrop = onDrop;
    this.#initialToken = identity.kind === 'token' ? identity.initialToken : undefined;
  }

  public get applicationIdentifier() {
    return this.#identity.applicationIdentifier;
  }

  public get subscriberId(): string | undefined {
    if (this.isSignedOut) {
      return undefined;
    }
    if (this.#identity.kind === 'subscriber') {
      return this.#identity.subscriber.subscriberId;
    }

    return this.#claims?.subscriberId;
  }

  public get contextKey(): string {
    if (this.#identity.kind === 'subscriber') {
      return buildContextKey(this.#identity.context);
    }

    return [...(this.#session?.contextKeys ?? [])].sort().join(',');
  }

  public get context() {
    return this.#identity.kind === 'subscriber' ? this.#identity.context : undefined;
  }

  public get contextHash() {
    return this.#identity.kind === 'subscriber' ? this.#identity.contextHash : undefined;
  }

  public get subscriberHash() {
    return this.#identity.kind === 'subscriber' ? this.#identity.subscriberHash : undefined;
  }

  public get subscriber() {
    return this.#identity.kind === 'subscriber' ? this.#identity.subscriber : undefined;
  }

  /**
   * The latest session the server returned for the current subscriber and context, or `undefined` until one has
   * resolved. Lets code that starts after `session.initialize.resolved` has fired read what it missed.
   */
  public get data(): SessionResponse | undefined {
    return this.#session;
  }

  private handleApplicationIdentifier(method: 'get' | 'store' | 'delete', identifier?: string): string | null {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }

    const key = 'novu_keyless_application_identifier';

    switch (method) {
      case 'get': {
        return window.localStorage.getItem(key);
      }

      case 'store': {
        if (identifier) {
          window.localStorage.setItem(key, identifier);
        }

        return null;
      }
      case 'delete': {
        window.localStorage.removeItem(key);

        return null;
      }
      default:
        return null;
    }
  }

  public start(): void {
    void this.#start(false);
  }

  public async changeIdentity(change: (current: SessionIdentity) => SessionIdentity): Promise<void> {
    const identity = change(this.#identity);
    if (isSameIdentity(this.#identity, identity) && !this.isSignedOut) {
      return;
    }

    this.#drop(identity, { kind: 'active' });
    // The running request belongs to the identity before, so views reset now instead of when it ends.
    if (this.#inFlight) {
      this.#emitter.emit('session.initialize.pending', { args: this.#eventArgs(identity) });
    }

    // Let a request that is already running finish first, so its token cannot overwrite the new one.
    while (this.#inFlight) {
      await this.#inFlight;
    }

    // A newer change was made while this one waited; that one sends the request.
    if (identity !== this.#identity) {
      return;
    }

    await this.#start(false);
  }

  /**
   * Rejects with a `NovuError` when the request must not go out, because it would run as the wrong subscriber.
   * Only a token source renews here (see `isExpired`); a subscriber session renews after a 401.
   */
  public async tokenForRequest(currentToken: string | undefined): Promise<string | undefined> {
    this.throwIfSignedOut();
    if (this.#identity.kind !== 'token' || currentToken === undefined) {
      return currentToken;
    }
    // A session request in flight may be about to record `currentToken`, or to replace the subscriber it belongs to.
    while (this.#inFlight) {
      await this.#inFlight;
    }
    this.throwIfSignedOut();
    const session = this.#session;
    if (session && this.#tokens.has(currentToken)) {
      if (!this.isExpired(session.token)) {
        return session.token;
      }
      const renewed = await this.refresh(session.token);
      if (renewed) {
        return renewed;
      }
      this.throwIfSignedOut();
      if (this.#tokens.has(currentToken)) {
        const status = this.#status;
        throw new NovuError(
          'The session could not be renewed, so the request was not sent',
          status.kind === 'unavailable' ? status.error : undefined
        );
      }
    }

    throw new ReplacedSessionError(
      'The request was made with a session that is no longer current, for example because another subscriber or context signed in, so it was not sent'
    );
  }

  public renewAt(token: string | undefined): number | undefined {
    if (token === undefined) {
      return undefined;
    }
    const claims = this.#claims;
    if (this.#identity.kind === 'subscriber' || !claims) {
      const expiresAt = getJwtExpiresAt(token);

      return expiresAt === undefined ? undefined : expiresAt - EXPIRY_SKEW_MS;
    }
    if (token !== this.#session?.token) {
      return Date.now();
    }

    return claims.renewAt;
  }

  public isExpired(token: string | undefined): boolean {
    const renewAt = this.renewAt(token);

    return renewAt !== undefined && Date.now() >= renewAt;
  }

  public async getTopicGrant(topicKey: string): Promise<string | undefined> {
    const identity = this.#identity;
    if (identity.kind !== 'token') {
      return undefined;
    }

    let grant: string | null;
    try {
      grant = await identity.getToken({ topicKey });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnOnce(
        `[Novu] ${reason}. Could not get a grant for ${topicKey} from the token source, so the subscription was not created.`
      );
      throw new SubscriptionNotAllowedError(topicKey, error);
    }
    if (grant === null) {
      throw new SubscriptionNotAllowedError(topicKey, undefined);
    }

    if (decodeJwtHeader(grant)?.typ !== TOPIC_GRANT_TYP) {
      const message =
        `[Novu] The token source answered the request for a grant to ${topicKey} with another kind of token. ` +
        'When it is asked for { topicKey }, mint the token with tokens.create({ topic: topicKey }).';
      warnOnce(message);
      throw new NovuError(message, undefined);
    }

    return grant;
  }

  public isCurrentToken(token: string): boolean {
    return this.#tokens.has(token);
  }

  /**
   * `signingIn` while a session request runs (calls made now wait for its answer), `unavailable` after a token source
   * failed with an outage, until the next sign-in succeeds, and `refused` after the server refused the session for want
   * of a subscriber token, until `signIn()` succeeds.
   */
  public get state(): SessionState {
    const status = this.#status;
    if (status.kind !== 'signedOut' && this.#inFlight) {
      return { kind: 'signingIn' };
    }

    return status.kind === 'unavailable' ? { kind: 'unavailable', error: status.error } : status;
  }

  /**
   * True after `signOut()`, or after the token source answered that nobody is signed in, until `signIn()` or a change
   * of subscriber or context.
   */
  public get isSignedOut(): boolean {
    return this.#status.kind === 'signedOut';
  }

  public get sessionFailure(): SignedOutError | SubscriberTokenRequiredError | undefined {
    const status = this.#status;
    switch (status.kind) {
      case 'active':
      case 'unavailable':
        return undefined;
      case 'signedOut':
        return new SignedOutError();
      case 'refused':
        return status.error;
      default: {
        const unhandled: never = status;

        return unhandled;
      }
    }
  }

  /** A refused call's answer does not say whether the environment is in development mode; the session does. */
  public refuse(
    { message, isDevelopmentMode, cause }: SubscriberTokenRefusal,
    token: string
  ): SubscriberTokenRequiredError {
    const error = new SubscriberTokenRequiredError(
      message,
      isDevelopmentMode ?? this.#session?.isDevelopmentMode === true,
      cause
    );
    if (this.#tokens.has(token)) {
      this.#refuse(error);
    }

    return error;
  }

  public throwIfSignedOut(): void {
    if (this.isSignedOut) {
      throw new SignedOutError();
    }
  }

  /**
   * Also cancels a sign-in started after the last sign-out, so its answer cannot sign the user back in. Already signed
   * out, it tells listeners only when it cancelled a sign-in.
   */
  public signOut(): void {
    if (!this.isSignedOut || this.#inFlight) {
      this.#signOuts += 1;
      this.#signOut();
    }
  }

  /**
   * A token source is asked again even while signed in: the app's login changed, and a sign-in already running may
   * have started before it. Another user in its answer is a switch, as on renewal.
   */
  public async signIn(): Promise<void> {
    const signOuts = this.#signOuts;
    while (this.#inFlight) {
      await this.#inFlight;
    }
    // The app's signOut() while this waited wins; an older request's refusal does not.
    if (signOuts === this.#signOuts && (this.isSignedOut || !this.#session || this.#identity.kind === 'token')) {
      await this.#start(false);
    }
  }

  /**
   * Asks the server for a new token for the current subscriber and context, for example after the old one expired.
   * Callers that ask while a session request is already running share that request.
   *
   * Pass `staleToken` (the token a failed request was sent with) to renew only that session:
   * - a token of a subscriber or context that has been replaced since → nothing is requested, `undefined`;
   * - a token older than the current one → nothing is requested, the current token (someone else renewed it);
   * - the current token of a subscriber session that has not expired → `undefined`: the 401 has another cause, and
   *   a new token would not fix it;
   * - otherwise the session is renewed. A token source always renews: its 401 can come from clock skew. Within
   *   `RENEWAL_COOLDOWN_MS` of an outage, or while signed out, it resolves to `undefined` without asking.
   *
   * Resolves to the token to use instead: newer than the stale one, for the same subscriber and context. A renewal
   * that fails or signs in someone else resolves to `undefined`, so the request is not resent as them.
   */
  public refresh(staleToken?: string): Promise<string | undefined> {
    if (staleToken !== undefined) {
      if (!this.#tokens.has(staleToken)) {
        return Promise.resolve(undefined);
      }

      if (staleToken !== this.#session?.token) {
        return Promise.resolve(this.#session?.token);
      }

      if (this.#identity.kind === 'subscriber' && !isJwtExpired(staleToken)) {
        return Promise.resolve(undefined);
      }
    }

    if (this.#inFlight) {
      return this.#inFlight;
    }
    if (!this.#maySignInOnItsOwn()) {
      return Promise.resolve(undefined);
    }

    return this.#start(true);
  }

  /**
   * Lets a call that found no session wait for a sign-in: the one running, or a new one when a token source failed
   * with an outage more than `RENEWAL_COOLDOWN_MS` ago. While signed out or refused it starts nothing: only `signIn()`
   * (or a change of subscriber or context) signs in again. A subscriber signed in with a hash never retries.
   */
  public retrySignIn(): boolean {
    if (this.#inFlight) {
      return true;
    }
    if (this.#identity.kind !== 'token' || !this.#maySignInOnItsOwn()) {
      return false;
    }
    void this.#start(false);

    return true;
  }

  #maySignInOnItsOwn(): boolean {
    const status = this.#status;
    switch (status.kind) {
      case 'active':
        return true;
      case 'signedOut':
      case 'refused':
        return false;
      case 'unavailable':
        return Date.now() - status.failedAt >= RENEWAL_COOLDOWN_MS;
      default: {
        const unhandled: never = status;

        return unhandled;
      }
    }
  }

  #start(renew: boolean): Promise<string | undefined> {
    const request: Promise<string | undefined> = this.#requestSession(renew, () => {
      // Before its result is emitted, so a call made by a listener does not wait on a request that already ended.
      if (this.#inFlight === request) {
        this.#inFlight = undefined;
      }
    });
    this.#inFlight = request;
    // After `#inFlight` is set, so a listener reads `state` as signing in.
    this.#emitter.emit('session.initialize.pending', { args: this.#eventArgs(this.#identity) });

    return request;
  }

  async #requestSession(renew: boolean, settle: () => void): Promise<string | undefined> {
    const identity = this.#identity;
    const args = this.#eventArgs(identity);
    try {
      const response =
        identity.kind === 'token'
          ? await this.#exchangeLoginToken(identity, renew)
          : await this.#initializeSubscriberSession(identity, renew);
      settle();

      if (identity !== this.#identity) {
        return undefined;
      }

      this.#session = response;
      this.#claims = identity.kind === 'token' ? this.#readClaims(response.token, this.#claims) : undefined;
      // Before recording: `subscriberId` reads as undefined while signed out.
      this.#status = { kind: 'active' };
      const subscriberChanged = this.#recordSignedIn();
      if (subscriberChanged) {
        this.#tokens.clear();
      }
      this.#tokens.add(response.token);
      this.#inboxService.setSessionToken(response.token);
      if (identity.kind === 'token') {
        this.#warnOnContextMismatch(identity);
      }

      if (response?.applicationIdentifier?.startsWith('pk_keyless_')) {
        this.handleApplicationIdentifier('store', response.applicationIdentifier);
      } else {
        this.handleApplicationIdentifier('delete');
      }

      // Listeners of the new subscriber must not find the previous one's data.
      if (subscriberChanged) {
        this.#onSubscriberChange();
      }
      this.#emitter.emit('session.initialize.resolved', { args, data: response });

      return subscriberChanged ? undefined : response.token;
    } catch (caught) {
      settle();
      if (identity !== this.#identity) {
        return undefined;
      }
      if (caught instanceof SignedOutError) {
        this.#signOut();

        return undefined;
      }
      if (caught instanceof SubscriberTokenRequiredError) {
        this.#refuse(caught);

        return undefined;
      }
      if (identity.kind === 'token') {
        this.#status = { kind: 'unavailable', failedAt: Date.now(), error: caught };
      }
      this.#emitter.emit('session.initialize.resolved', { args, error: caught });

      return undefined;
    }
  }

  #signOut(): void {
    const args = this.#eventArgs(this.#identity);
    this.#inFlight = undefined;
    this.#drop({ ...this.#identity }, { kind: 'signedOut' });
    this.#emitter.emit('session.initialize.resolved', { args, error: new SignedOutError() });
  }

  #refuse(error: SubscriberTokenRequiredError): void {
    const args = this.#eventArgs(this.#identity);
    this.#inFlight = undefined;
    this.#drop({ ...this.#identity }, { kind: 'refused', error });
    this.#emitter.emit('session.initialize.resolved', { args, error });
  }

  /** `identity` must be a new object: a request still running compares against the old one and records nothing. */
  #drop(identity: SessionIdentity, status: SessionStatus): void {
    this.#identity = identity;
    this.#session = undefined;
    this.#claims = undefined;
    this.#tokens.clear();
    this.#signedInAs = { kind: 'dropped' };
    this.#status = status;
    this.#inboxService.setSessionToken(undefined);
    this.#onDrop();
  }

  #warnOnContextMismatch(identity: TokenIdentity): void {
    const requested = buildContextKey(identity.context);
    if (requested && requested !== this.contextKey) {
      warnOnce(
        `[Novu] Context ${requested} was asked for, but the token is for ${this.contextKey || 'none'}; the token wins.`
      );
    }
  }

  #recordSignedIn(): boolean {
    const previous = this.#signedInAs;
    const current = { kind: 'signedIn', subscriberId: this.subscriberId, contextKey: this.contextKey } as const;
    this.#signedInAs = current;
    switch (previous.kind) {
      case 'never':
        return false;
      case 'dropped':
        return true;
      case 'signedIn':
        return previous.subscriberId !== current.subscriberId || previous.contextKey !== current.contextKey;
      default: {
        const unhandled: never = previous;

        return unhandled;
      }
    }
  }

  #readClaims(token: string, previous: TokenSessionClaims | undefined): TokenSessionClaims {
    const payload = decodeJwtPayload(token);
    const subscriberId = typeof payload?.subscriberId === 'string' ? payload.subscriberId : undefined;
    const issuedAt = payload?.iat;
    const expiresAt = getJwtExpiresAt(token) ?? Number.POSITIVE_INFINITY;
    const clockOffsetMs = typeof issuedAt === 'number' ? issuedAt * 1000 - Date.now() : 0;
    const serverNow = Date.now() + clockOffsetMs;
    const extendsPrevious =
      !previous || previous.subscriberId !== subscriberId || expiresAt > previous.serverExpiresAtMs;
    const serverRenewAt = renewalTime({ serverNow, expiresAt, extendsPrevious });

    return {
      subscriberId,
      renewAt: serverRenewAt === undefined ? undefined : serverRenewAt - clockOffsetMs,
      serverExpiresAtMs: expiresAt,
    };
  }

  #eventArgs(identity: SessionIdentity): InitializeSessionArgs {
    const defaultSchedule = this.#defaultSchedule;
    if (identity.kind === 'token') {
      return { applicationIdentifier: identity.applicationIdentifier, defaultSchedule };
    }
    const { kind: _, ...subscriberArgs } = identity;

    return { ...subscriberArgs, defaultSchedule };
  }

  /**
   * With `renew`, only the subscriber's identity is sent: the profile fields given at start-up would otherwise
   * overwrite changes made on the server since then.
   */
  async #initializeSubscriberSession(identity: SubscriberIdentity, renew: boolean): Promise<SessionResponse> {
    const { subscriber, subscriberHash, contextHash, applicationIdentifier, context } = identity;
    const currentTimezone = isBrowser() ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;
    let finalApplicationIdentifier = applicationIdentifier;
    if (finalApplicationIdentifier) {
      this.handleApplicationIdentifier('delete');
    } else {
      finalApplicationIdentifier = this.handleApplicationIdentifier('get') ?? '';
    }

    return this.#inboxService.initializeSession({
      applicationIdentifier: finalApplicationIdentifier,
      subscriberHash,
      contextHash,
      subscriber: renew
        ? { subscriberId: subscriber.subscriberId }
        : { ...subscriber, timezone: subscriber.timezone ?? currentTimezone },
      defaultSchedule: renew ? undefined : this.#defaultSchedule,
      context,
    });
  }

  async #exchangeLoginToken(identity: TokenIdentity, renew: boolean): Promise<SessionResponse> {
    const exchange = (subscriberToken: string) =>
      this.#inboxService.initializeSession({
        applicationIdentifier: identity.applicationIdentifier,
        subscriberToken,
        defaultSchedule: renew ? undefined : this.#defaultSchedule,
      });

    const initialToken = this.#initialToken;
    this.#initialToken = undefined;
    if (initialToken && !isJwtExpired(initialToken)) {
      try {
        return await exchange(initialToken);
      } catch (error) {
        // An expired (401) or otherwise rejected (400, e.g. a rotated signing key) server-rendered token is replaced.
        if (!(error instanceof HttpError) || error.status < 400 || error.status >= 500) {
          throw error;
        }
      }
    }

    return exchange(await this.#fetchLoginToken(identity));
  }

  /** The customer sees nothing in the Inbox while their token source fails, so the reason goes to the console. */
  async #fetchLoginToken(identity: TokenIdentity): Promise<string> {
    let token: string | null;
    try {
      token = await identity.getToken(identity.context ? { context: identity.context } : {});
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnOnce(`[Novu] ${reason}. Calls fail until getting a token succeeds; the next call after 10 s tries again.`);
      throw error;
    }
    if (token === null) {
      throw new SignedOutError();
    }

    return token;
  }
}
