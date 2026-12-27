import { HttpClient, InboxService } from './api';
import { ChannelConnections } from './channel-connections';
import { ChannelEndpoints } from './channel-endpoints';
import type { EventHandler, EventNames, Events } from './event-emitter';
import { NovuEventEmitter } from './event-emitter';
import { Notifications } from './notifications';
import { Preferences } from './preferences';
import { Session, type SessionState } from './session';
import {
  type IdentityChange,
  resolveSessionIdentity,
  type SessionIdentity,
  warnOnce,
  withContext,
  withSubscriber,
} from './session/identity';
import { Subscriptions } from './subscriptions';
import type {
  Context,
  ContextIdsInput,
  InboxThemeReport,
  NovuOptions,
  Session as SessionData,
  StandardNovuOptions,
  Subscriber,
  TokenNovuOptions,
} from './types';
import type { WebChat } from './web-chat';
import { createSocket } from './ws';
import type { BaseSocketInterface } from './ws/base-socket';

type KeysOfEach<T> = T extends unknown ? keyof T : never;
type NovuOptionKey = KeysOfEach<StandardNovuOptions | TokenNovuOptions>;

type KnownOptionKeysOnly<O> = { [K in keyof O]: string extends K ? O[K] : K extends NovuOptionKey ? O[K] : never };

type ChangeContextOptions<O extends NovuOptions> = O extends TokenNovuOptions
  ? {
      context: ContextIdsInput;
      /** @deprecated Not allowed with a token source: the token replaces HMAC hashes. Remove `contextHash`. */
      contextHash?: never;
    }
  : {
      context: Context;
      /**
       * @deprecated Sign in with subscriber tokens (`tokenEndpoint` or `getToken`) instead; the token signs the context.
       * See https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac
       */
      contextHash?: string;
    };

export class Novu<O extends NovuOptions = NovuOptions> {
  #emitter: NovuEventEmitter;
  #session: Session;
  #httpClient: HttpClient;
  #inboxService: InboxService;
  #webChat?: WebChat;
  #webChatLoad?: Promise<WebChat>;
  #options: O;

  public readonly notifications: Notifications;
  public readonly preferences: Preferences;
  public readonly subscriptions: Subscriptions;
  public readonly channelConnections: ChannelConnections;
  public readonly channelEndpoints: ChannelEndpoints;
  public readonly socket: BaseSocketInterface;

  public on: <Key extends EventNames>(eventName: Key, listener: EventHandler<Events[Key]>) => () => void;
  /**
   * @deprecated
   * Use the cleanup function returned by the "on" method instead.
   */
  public off: <Key extends EventNames>(eventName: Key, listener: EventHandler<Events[Key]>) => void;

  public get applicationIdentifier() {
    return this.#session.applicationIdentifier;
  }

  public get subscriberId() {
    return this.#session.subscriberId;
  }

  public get context() {
    return this.#session.context;
  }

  /**
   * True after `signOut()`, or after the token source answered that nobody is signed in, until `signIn()`.
   * While it is true, calls fail with a `NovuError` whose `originalError` is a `SignedOutError`.
   */
  public get isSignedOut(): boolean {
    return this.#session.isSignedOut;
  }

  /** @internal */
  public get sessionState(): SessionState {
    return this.#session.state;
  }

  public get contextHash() {
    return this.#session.contextHash;
  }

  public get options(): O {
    return this.#options;
  }

  public get contextKey() {
    return this.#session.contextKey;
  }

  /**
   * The latest session the server returned for the current subscriber and context (branding, development mode,
   * snooze limit, context keys), or `undefined` until it has resolved. Read it when you start listening after
   * `session.initialize.resolved` may already have fired.
   */
  public get session(): SessionData | undefined {
    return this.#session.data;
  }

  /** @internal The Inbox UI calls this when the session asks for its theme. */
  public reportInboxTheme(theme: InboxThemeReport): Promise<void> {
    return this.#inboxService.reportTheme(theme);
  }

  /**
   * True after `loadWebChat` has resolved on this instance.
   */
  public get isWebChatLoaded(): boolean {
    return this.#webChat !== undefined;
  }

  /**
   * Web Chat client. Call `loadWebChat` before first use.
   * @throws When Web Chat has not been loaded yet.
   */
  public get webChat(): WebChat {
    if (!this.#webChat) {
      throw new Error('Web Chat is not loaded. Call await novu.loadWebChat() before accessing novu.webChat.');
    }

    return this.#webChat;
  }

  /**
   * Load the Web Chat module. Safe to call more than one time.
   * Apps that never call this method do not download the Web Chat bundle.
   */
  public loadWebChat(): Promise<WebChat> {
    if (this.#webChat) {
      return Promise.resolve(this.#webChat);
    }

    if (this.#webChatLoad) {
      return this.#webChatLoad;
    }

    this.#webChatLoad = (async () => {
      try {
        const { createBoundWebChat } = await import('./web-chat/bind-web-chat');
        this.#webChat = createBoundWebChat({
          inboxService: this.#inboxService,
          emitter: this.#emitter,
          httpClient: this.#httpClient,
          socket: this.socket,
        });

        return this.#webChat;
      } catch (error) {
        this.#webChatLoad = undefined;
        throw error;
      }
    })();

    return this.#webChatLoad;
  }

  constructor(options: O & KnownOptionKeysOnly<O>) {
    this.#options = options;
    this.#httpClient = new HttpClient({
      apiUrl: options.apiUrl || options.backendUrl,
    });
    this.#inboxService = new InboxService({
      httpClient: this.#httpClient,
    });
    this.#emitter = new NovuEventEmitter();
    const { identity, warnings } = resolveSessionIdentity(options);
    warnings.forEach(warnOnce);
    this.#session = new Session(
      {
        identity,
        defaultSchedule: options.defaultSchedule,
        onSubscriberChange: () => void this.#resetForNewSubscriber(),
        onDrop: () => {
          this.clearCache();
          void this.socket.disconnect();
        },
      },
      this.#inboxService,
      this.#emitter
    );

    this.#session.start();
    this.#httpClient.setSession(this.#session);
    this.notifications = new Notifications({
      useCache: options.useCache ?? true,
      inboxServiceInstance: this.#inboxService,
      eventEmitterInstance: this.#emitter,
    });
    this.preferences = new Preferences({
      useCache: options.useCache ?? true,
      inboxServiceInstance: this.#inboxService,
      eventEmitterInstance: this.#emitter,
    });
    this.subscriptions = new Subscriptions({
      session: this.#session,
      useCache: options.useCache ?? true,
      inboxServiceInstance: this.#inboxService,
      eventEmitterInstance: this.#emitter,
    });
    this.channelConnections = new ChannelConnections({
      inboxServiceInstance: this.#inboxService,
      eventEmitterInstance: this.#emitter,
    });
    this.channelEndpoints = new ChannelEndpoints({
      inboxServiceInstance: this.#inboxService,
      eventEmitterInstance: this.#emitter,
    });
    this.socket = createSocket({
      socketUrl: options.socketUrl,
      socketOptions: options.socketOptions,
      eventEmitterInstance: this.#emitter,
      inboxServiceInstance: this.#inboxService,
      session: this.#session,
    });
    this.on = (eventName, listener) => {
      if (this.socket.isSocketEvent(eventName)) {
        this.socket.connect();
      }

      const cleanup = this.#emitter.on(eventName, listener);

      return () => {
        cleanup();
      };
    };

    this.off = (eventName, listener) => {
      this.#emitter.off(eventName, listener);
    };
  }

  private clearCache(): void {
    this.notifications.cache.clearAll();
    this.preferences.cache.clearAll();
    this.preferences.scheduleCache.clearAll();
    this.subscriptions.cache.clearAll();
    this.#webChat?.clearCache();
  }

  /**
   * Drops the previous subscriber's data and closes the socket before the new session reaches listeners. The socket
   * reconnects once that session has handed it the new token.
   */
  async #resetForNewSubscriber(): Promise<void> {
    this.clearCache();

    const disconnectResult = await this.socket.disconnect();
    if (!disconnectResult.error) {
      await this.socket.connect();
    }
  }

  /**
   * Signs the user out: drops their session and cached data, closes the socket and stops renewing in the background.
   * Calls made meanwhile fail with a `NovuError` whose `originalError` is a `SignedOutError` and ask nobody for a
   * token, and `session.initialize.resolved` fires with a `SignedOutError`. The client stays signed out until
   * `signIn()`. When the next user logs in, call it. `changeContext`, and `changeSubscriber` with a hash, also sign in
   * again.
   */
  public async signOut(): Promise<void> {
    this.#session.signOut();
  }

  /**
   * Call it when your app's login changes: after a login, or a switch to another account. With a token source it asks
   * for a token at once, even within the 10 seconds after an outage, and shows whoever the token is for: the same user
   * keeps their data, another user replaces it, and nobody signs the client out. With a hash it signs the same
   * subscriber in again after `signOut()`. It resolves after `session.initialize.resolved` and does not throw.
   */
  public signIn(): Promise<void> {
    return this.#session.signIn();
  }

  /**
   * Switches to another subscriber signed in with a hash: drops the current subscriber's session, cached data and
   * socket at once, then signs the new one in with a new session and socket.
   *
   * With a token source it rejects with a `NovuError`: the token decides the subscriber. When your app's login
   * changes, call `signIn()`, which asks your token route again for whoever is signed in.
   */
  public async changeSubscriber(options: {
    subscriber: Subscriber;
    /**
     * @deprecated Sign in with subscriber tokens (`tokenEndpoint` or `getToken`) instead.
     * See https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac
     */
    subscriberHash?: string;
  }): Promise<void> {
    await this.#changeIdentity((current) => withSubscriber(current, options));
  }

  /**
   * Switches context, for example when the user switches organization. It drops the current context's session,
   * cached data and socket at once, even if signing in to the new context then fails or is refused, and signs in to
   * the new one with a new session and socket. Answers of the old context that arrive later are dropped. Switching to
   * the context already signed in does nothing.
   *
   * With a token source, the token route is asked for `{ context }` with the new context's ids, and its answer is
   * handled as at sign-in: a 401 or 403 (or `null` from `getToken`) signs the client out, and another failure retries
   * 10 seconds later. Pass ids only: the token route signs any context `data`, so `data` and `contextHash` are dropped
   * with a warning. With a hash, pass the new context's `contextHash`.
   *
   * @example
   * const novu = new Novu({ applicationIdentifier, tokenEndpoint: '/api/novu-token', context: { tenant: 'acme' } });
   * // The user picks another organization:
   * await novu.changeContext({ context: { tenant: 'globex' } });
   */
  public async changeContext(options: ChangeContextOptions<O>): Promise<void> {
    await this.#changeIdentity((current) => withContext(current, options));
  }

  #changeIdentity(change: (current: SessionIdentity) => IdentityChange): Promise<void> {
    return this.#session.changeIdentity((current) => {
      const { identity, warnings } = change(current);
      warnings.forEach(warnOnce);

      return identity;
    });
  }
}
