import type { AgentEventEnvelope } from '@novu/agent-event-protocol';
import io, { Socket as SocketIO } from 'socket.io-client';
import type { InboxService } from '../api';
import { BaseModule } from '../base-module';
import {
  NotificationArchivedEvent,
  NotificationDeletedEvent,
  NotificationReceivedEvent,
  NotificationUnreadEvent,
  NotificationUnseenEvent,
  NotificationUpdatedEvent,
  NovuEventEmitter,
  SocketEventNames,
  WebChatAgentEvent,
} from '../event-emitter';
import { Notification } from '../notifications';
import { InboxNotification, NotificationChanges, Result, Session, WebSocketEvent } from '../types';
import { NovuError } from '../utils/errors';
import type { BaseSocketInterface, SocketSession } from './base-socket';
import { mapToNotification, type SocketMessage, subscriberIdOfToken } from './map-to-notification';
import { type CancelHandover, scheduleSessionHandover } from './session-handover';

const PRODUCTION_SOCKET_URL = 'https://ws.novu.co';
const NOTIFICATION_RECEIVED: NotificationReceivedEvent = 'notifications.notification_received';
const NOTIFICATION_ARCHIVED: NotificationArchivedEvent = 'notifications.notification_archived';
const NOTIFICATION_DELETED: NotificationDeletedEvent = 'notifications.notification_deleted';
const NOTIFICATION_UPDATED: NotificationUpdatedEvent = 'notifications.notification_updated';
const UNSEEN_COUNT_CHANGED: NotificationUnseenEvent = 'notifications.unseen_count_changed';
const UNREAD_COUNT_CHANGED: NotificationUnreadEvent = 'notifications.unread_count_changed';
const WEB_CHAT_AGENT_EVENT: WebChatAgentEvent = 'web_chat.agent_event';

export class Socket extends BaseModule implements BaseSocketInterface {
  #token: string;
  #subscriberId = '';
  #emitter: NovuEventEmitter;
  #socketIo: SocketIO | undefined;
  #socketUrl: string;
  #socketOptions?: Record<string, unknown>;
  #session?: SocketSession;
  /** The token sent with the latest connection attempt. */
  #handshakeToken: string | undefined;
  #tokenRetryTimeout: ReturnType<typeof setTimeout> | undefined;
  #cancelHandover: CancelHandover = () => {};

  constructor({
    socketUrl,
    socketOptions,
    inboxServiceInstance,
    eventEmitterInstance,
    session,
  }: {
    socketUrl?: string;
    socketOptions?: Record<string, unknown>;
    inboxServiceInstance: InboxService;
    eventEmitterInstance: NovuEventEmitter;
    session?: SocketSession;
  }) {
    super({
      eventEmitterInstance,
      inboxServiceInstance,
    });
    this.#emitter = eventEmitterInstance;
    this.#socketUrl = socketUrl ?? PRODUCTION_SOCKET_URL;
    this.#socketOptions = socketOptions;
    this.#session = session;
  }

  protected onSessionSuccess({ token }: Session): void {
    this.#token = token;
    this.#subscriberId = subscriberIdOfToken(token);
  }

  #notificationReceived = ({ message }: { message: SocketMessage }) => {
    this.#emitter.emit(NOTIFICATION_RECEIVED, {
      result: new Notification(mapToNotification(message, this.#subscriberId), this.#emitter, this._inboxService),
    });
  };

  #notificationArchived = (result: { notificationIds: string[] }) => {
    this.#emitter.emit(NOTIFICATION_ARCHIVED, { result });
  };

  #notificationDeleted = (result: { notificationIds: string[] }) => {
    this.#emitter.emit(NOTIFICATION_DELETED, { result });
  };

  #notificationUpdated = ({
    notification,
    ...result
  }: {
    notificationIds: string[];
    changes: NotificationChanges;
    notification?: InboxNotification;
  }) => {
    this.#emitter.emit(NOTIFICATION_UPDATED, {
      result: {
        ...result,
        notification: notification && new Notification(notification, this.#emitter, this._inboxService),
      },
    });
  };

  #unseenCountChanged = ({ unseenCount }: { unseenCount: number }) => {
    this.#emitter.emit(UNSEEN_COUNT_CHANGED, {
      result: unseenCount,
    });
  };

  #unreadCountChanged = ({ counts }: { counts: { total: number; severity: Record<string, number> } }) => {
    this.#emitter.emit(UNREAD_COUNT_CHANGED, {
      result: counts,
    });
  };

  #agentEvent = (envelope: AgentEventEnvelope) => {
    this.#emitter.emit(WEB_CHAT_AGENT_EVENT, {
      result: envelope,
    });
  };

  /** socket.io asks for this on every connection attempt, so each one carries the newest session. */
  #sendCurrentToken = (send: (auth: Record<string, unknown>) => void): void => {
    const callerAuth = this.#socketOptions?.auth;
    const sendWithSession = (fields: unknown = {}) => {
      this.#handshakeToken = this.#token;
      send({ ...(typeof fields === 'object' && fields !== null ? fields : {}), token: this.#token });
    };

    if (typeof callerAuth === 'function') {
      callerAuth(sendWithSession);
    } else {
      sendWithSession(callerAuth);
    }
  };

  /**
   * The server checks the token only when the socket connects. When it rejects an expired token it disconnects
   * the socket, and socket.io does not reconnect after a server disconnect, so get a new token and connect again.
   */
  async #reconnectWithFreshToken(socket: SocketIO): Promise<void> {
    this.#tokenRetryTimeout = undefined;
    if (!this.#session || socket !== this.#socketIo) {
      return;
    }

    // The browser's estimate of the expiry can trail the server's by a moment, so a token that still looks valid
    // is checked again later.
    if (!this.#session.isExpired(this.#handshakeToken)) {
      this.#retryWithFreshTokenLater(socket);

      return;
    }

    await this.#connectWithFreshToken(socket);
  }

  /** socket.io stopped retrying after the server disconnect, so keep checking here. */
  #retryWithFreshTokenLater(socket: SocketIO): void {
    this.#tokenRetryTimeout = setTimeout(
      () => void this.#reconnectWithFreshToken(socket),
      socket.io.reconnectionDelayMax()
    );
  }

  /** Renews an expired token, then connects. Without a fresh token it tries again later. */
  async #connectWithFreshToken(socket: SocketIO): Promise<void> {
    const hasFreshToken =
      !this.#session?.isExpired(this.#token) || (await this.#session.refresh().catch(() => undefined)) !== undefined;

    if (socket !== this.#socketIo) {
      return;
    }

    if (!hasFreshToken) {
      this.#retryWithFreshTokenLater(socket);

      return;
    }

    socket.connect();
  }

  async #initializeSocket(): Promise<void> {
    if (this.#socketIo) {
      return;
    }

    const args = { socketUrl: this.#socketUrl };
    this.#emitter.emit('socket.connect.pending', { args });

    this.#socketIo = io(this.#socketUrl, {
      reconnectionDelayMax: 10000,
      transports: ['websocket'],
      ...(this.#socketOptions ?? {}),
      auth: this.#sendCurrentToken,
    });

    const socket = this.#socketIo;

    socket.io.on('reconnect_attempt', () => {
      if (this.#session?.isExpired(this.#token)) {
        // This attempt still carries the expired token; the next one picks up the new token.
        this.#session.refresh().catch(() => undefined);
      }
    });

    let hadOutage = false;
    let handingOver = false;

    this.#socketIo.on('connect', () => {
      clearTimeout(this.#tokenRetryTimeout);
      this.#tokenRetryTimeout = undefined;
      this.#cancelHandover();
      this.#cancelHandover = scheduleSessionHandover({
        session: this.#session,
        handshakeToken: this.#handshakeToken,
        currentToken: () => this.#token,
        reconnect: () => {
          handingOver = true;
          socket.disconnect();
          socket.connect();
        },
      });
      this.#emitter.emit('socket.connect.resolved', { args });
      if (hadOutage) {
        hadOutage = false;
        this.#emitter.emit('socket.reconnect.resolved', { args });
      }
    });

    this.#socketIo.on('connect_error', (error) => {
      hadOutage = true;
      this.#emitter.emit('socket.connect.resolved', { args, error });
    });

    this.#socketIo.on('disconnect', (reason) => {
      if (this.#socketIo !== undefined && socket !== this.#socketIo) {
        hadOutage = true;

        return;
      }

      this.#cancelHandover();
      hadOutage = true;
      if (handingOver) {
        handingOver = false;

        return;
      }
      this.#emitter.emit('socket.disconnect.resolved', { args });

      if (reason === 'io server disconnect') {
        void this.#reconnectWithFreshToken(socket);
      }
    });

    this.#socketIo?.on(WebSocketEvent.RECEIVED, this.#notificationReceived);
    this.#socketIo?.on(WebSocketEvent.ARCHIVED, this.#notificationArchived);
    this.#socketIo?.on(WebSocketEvent.DELETED, this.#notificationDeleted);
    this.#socketIo?.on(WebSocketEvent.UPDATED, this.#notificationUpdated);
    this.#socketIo?.on(WebSocketEvent.UNSEEN, this.#unseenCountChanged);
    this.#socketIo?.on(WebSocketEvent.UNREAD, this.#unreadCountChanged);
    this.#socketIo?.on(WebSocketEvent.AGENT_EVENT, this.#agentEvent);
  }

  async #handleConnectSocket(): Result<void> {
    try {
      await this.#initializeSocket();

      return {};
    } catch (error) {
      return { error: new NovuError('Failed to initialize the socket', error) };
    }
  }

  async #handleDisconnectSocket(): Result<void> {
    try {
      clearTimeout(this.#tokenRetryTimeout);
      this.#tokenRetryTimeout = undefined;
      this.#cancelHandover();
      this.#socketIo?.disconnect();
      this.#socketIo = undefined;

      return {};
    } catch (error) {
      return { error: new NovuError('Failed to disconnect from the socket', error) };
    }
  }

  isSocketEvent(eventName: string): eventName is SocketEventNames {
    return (
      eventName === NOTIFICATION_RECEIVED ||
      eventName === NOTIFICATION_ARCHIVED ||
      eventName === NOTIFICATION_DELETED ||
      eventName === NOTIFICATION_UPDATED ||
      eventName === UNSEEN_COUNT_CHANGED ||
      eventName === UNREAD_COUNT_CHANGED ||
      eventName === WEB_CHAT_AGENT_EVENT
    );
  }

  async connect(): Result<void> {
    if (this.#token && (this.#session?.isCurrentToken(this.#token) ?? true)) {
      return this.#handleConnectSocket();
    }

    return this.callWithSession(this.#handleConnectSocket.bind(this));
  }

  async reconnect(): Result<void> {
    const socket = this.#socketIo;
    if (!socket) {
      return {};
    }

    try {
      clearTimeout(this.#tokenRetryTimeout);
      this.#tokenRetryTimeout = undefined;
      socket.disconnect();
      await this.#connectWithFreshToken(socket);

      return {};
    } catch (error) {
      return { error: new NovuError('Failed to reconnect the socket', error) };
    }
  }

  async disconnect(): Result<void> {
    if (this.#socketIo) {
      return this.#handleDisconnectSocket();
    }
    // NovuProvider unmount disconnects; that must not sign anyone in.
    if (this.#session?.isSignedOut) {
      return {};
    }

    return this.callWithSession(this.#handleDisconnectSocket.bind(this));
  }
}
