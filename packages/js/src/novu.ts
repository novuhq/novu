import { HttpClient, InboxService } from './api';
import { ChannelConnections } from './channel-connections';
import { ChannelEndpoints } from './channel-endpoints';
import type { EventHandler, EventNames, Events } from './event-emitter';
import { NovuEventEmitter } from './event-emitter';
import { Notifications } from './notifications';
import { Preferences } from './preferences';
import { Session, type SessionState } from './session';
import { resolveSessionIdentity, warnOnce } from './session/identity';
import { Subscriptions } from './subscriptions';
import type { Context, NovuOptions, Session as SessionData, Subscriber } from './types';
import type { WebChat } from './web-chat';
import { createSocket } from './ws';
import type { BaseSocketInterface } from './ws/base-socket';

export class Novu {
  #emitter: NovuEventEmitter;
  #session: Session;
  #httpClient: HttpClient;
  #inboxService: InboxService;
  #webChat?: WebChat;
  #webChatLoad?: Promise<WebChat>;
  #options: NovuOptions;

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

  public get options() {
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

  constructor(options: NovuOptions) {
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
        onSignOut: () => {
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
   * `signIn()`. When the next user logs in, call it. A subscriber signed in with a hash also signs in again on
   * `changeSubscriber` or `changeContext`.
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
   * @deprecated
   */
  public async changeSubscriber(options: { subscriber: Subscriber; subscriberHash?: string }): Promise<void> {
    await this.#session.changeIdentity((current) => ({
      ...current,
      subscriber: options.subscriber,
      subscriberHash: options.subscriberHash,
    }));
  }

  /**
   * @deprecated
   */
  public async changeContext(options: { context: Context; contextHash?: string }): Promise<void> {
    await this.#session.changeIdentity((current) => ({
      ...current,
      context: options.context,
      contextHash: options.contextHash,
    }));
  }
}
