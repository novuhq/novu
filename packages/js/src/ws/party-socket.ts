import 'event-target-polyfill';
import type { AgentEventEnvelope } from '@novu/agent-event-protocol';
import { WebSocket } from 'partysocket';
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
import { Result, Session, WebSocketEvent } from '../types';
import { NovuError } from '../utils/errors';
import type { BaseSocketInterface, SocketSession } from './base-socket';
import { mapToNotification, subscriberIdOfToken } from './map-to-notification';
import { installMessageEventPolyfill } from './message-event-polyfill';
import { type CancelHandover, scheduleSessionHandover } from './session-handover';

export const PRODUCTION_SOCKET_URL = 'wss://socket.novu.co';

const SOCKET_PROTOCOL = 'novu.v1';
const SESSION_PROTOCOL_PREFIX = 'novu.session.';

const HIBERNATION_HEARTBEAT_MS = 25_000;
const HIBERNATION_PING_PAYLOAD = 'ping';

const NOTIFICATION_RECEIVED: NotificationReceivedEvent = 'notifications.notification_received';
const NOTIFICATION_ARCHIVED: NotificationArchivedEvent = 'notifications.notification_archived';
const NOTIFICATION_DELETED: NotificationDeletedEvent = 'notifications.notification_deleted';
const NOTIFICATION_UPDATED: NotificationUpdatedEvent = 'notifications.notification_updated';
const UNSEEN_COUNT_CHANGED: NotificationUnseenEvent = 'notifications.unseen_count_changed';
const UNREAD_COUNT_CHANGED: NotificationUnreadEvent = 'notifications.unread_count_changed';
const WEB_CHAT_AGENT_EVENT: WebChatAgentEvent = 'web_chat.agent_event';

export class PartySocketClient extends BaseModule implements BaseSocketInterface {
  #token: string;
  #subscriberId = '';
  #emitter: NovuEventEmitter;
  #partySocket: WebSocket | undefined;
  #socketUrl: string;
  #socketOptions?: Record<string, unknown>;
  #hibernationHeartbeatIntervalId: ReturnType<typeof setInterval> | undefined;
  /** partysocket's retryCount at the last open or close, to tell a scheduled retry from giving up */
  #lastRetryCount = 0;
  #hasGivenUp = false;
  /** Set once 'socket.disconnect.resolved' went out for the current outage, cleared on 'open' */
  #disconnectEmitted = false;
  /** Set when reconnect() replaced the socket, so the replacement's first 'open' is reported as a reconnect */
  #replaced = false;
  #session?: SocketSession;
  #handshakeToken: string | undefined;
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

  #notificationReceived = (event: MessageEvent) => {
    try {
      const data = JSON.parse(event.data);
      if (data.event === WebSocketEvent.RECEIVED) {
        this.#emitter.emit(NOTIFICATION_RECEIVED, {
          result: new Notification(
            mapToNotification(data.data.message, this.#subscriberId),
            this.#emitter,
            this._inboxService
          ),
        });
      }
    } catch (error) {
      console.log('error', error);
      // Failed to parse notification received event
    }
  };

  #unseenCountChanged = (event: MessageEvent) => {
    try {
      const data = JSON.parse(event.data);
      if (data.event === WebSocketEvent.UNSEEN) {
        this.#emitter.emit(UNSEEN_COUNT_CHANGED, {
          result: data.data.unseenCount,
        });
      }
    } catch (error) {
      // Failed to parse unseen count changed event
    }
  };

  #unreadCountChanged = (event: MessageEvent) => {
    try {
      const data = JSON.parse(event.data);
      if (data.event === WebSocketEvent.UNREAD) {
        this.#emitter.emit(UNREAD_COUNT_CHANGED, {
          result: data.data.counts,
        });
      }
    } catch (error) {
      // Failed to parse unread count changed event
    }
  };

  #agentEvent = (event: MessageEvent) => {
    try {
      const data = JSON.parse(event.data);
      if (data.event === WebSocketEvent.AGENT_EVENT) {
        this.#emitter.emit(WEB_CHAT_AGENT_EVENT, {
          result: data.data as AgentEventEnvelope,
        });
      }
    } catch (error) {
      // Failed to parse agent event
    }
  };

  #handleMessage = (event: MessageEvent) => {
    if (event.data === HIBERNATION_PING_PAYLOAD || event.data === 'pong') {
      return;
    }

    try {
      const data = JSON.parse(event.data);

      switch (data.event) {
        case WebSocketEvent.RECEIVED:
          this.#notificationReceived(event);
          break;
        case WebSocketEvent.ARCHIVED:
          this.#emitter.emit(NOTIFICATION_ARCHIVED, { result: data.data });
          break;
        case WebSocketEvent.DELETED:
          this.#emitter.emit(NOTIFICATION_DELETED, { result: data.data });
          break;
        case WebSocketEvent.UPDATED:
          this.#emitter.emit(NOTIFICATION_UPDATED, {
            result: {
              ...data.data,
              notification:
                data.data.notification && new Notification(data.data.notification, this.#emitter, this._inboxService),
            },
          });
          break;
        case WebSocketEvent.UNSEEN:
          this.#unseenCountChanged(event);
          break;
        case WebSocketEvent.UNREAD:
          this.#unreadCountChanged(event);
          break;
        case WebSocketEvent.AGENT_EVENT:
          this.#agentEvent(event);
          break;
        default:
        // Unknown WebSocket event type
      }
    } catch (error) {
      // Failed to parse WebSocket message
    }
  };

  #clearHibernationHeartbeat(): void {
    if (this.#hibernationHeartbeatIntervalId !== undefined) {
      clearInterval(this.#hibernationHeartbeatIntervalId);
      this.#hibernationHeartbeatIntervalId = undefined;
    }
  }

  #clearCurrentSocket(): void {
    this.#clearHibernationHeartbeat();
    this.#cancelHandover();
    this.#partySocket = undefined;
  }

  #startHibernationHeartbeat(): void {
    this.#clearHibernationHeartbeat();

    this.#hibernationHeartbeatIntervalId = setInterval(() => {
      const socket = this.#partySocket;

      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }

      try {
        socket.send(HIBERNATION_PING_PAYLOAD);
      } catch {
        // Socket may have closed between readyState check and send
      }
    }, HIBERNATION_HEARTBEAT_MS);
  }

  /**
   * partysocket bumps retryCount when a close schedules another attempt. At a caller-provided `maxRetries` it
   * leaves the count as it was and stops for good; its `reconnect()` cannot restart it from there.
   */
  #trackGiveUp(socket: WebSocket): void {
    const maxRetries = Number(this.#socketOptions?.maxRetries ?? Number.POSITIVE_INFINITY);

    this.#hasGivenUp = socket.retryCount >= maxRetries && socket.retryCount === this.#lastRetryCount;
    this.#lastRetryCount = socket.retryCount;
  }

  /**
   * The socket only checks the token when it connects, so an open socket keeps working after the token expires.
   * A reconnect with the expired token would be rejected on every attempt, so get a new token first.
   */
  #getProtocols = async (): Promise<string[]> => {
    if (this.#session?.isExpired(this.#token)) {
      await this.#session.refresh().catch(() => undefined);
    }

    this.#handshakeToken = this.#token;

    return [SOCKET_PROTOCOL, `${SESSION_PROTOCOL_PREFIX}${this.#token}`];
  };

  async #initializeSocket(): Promise<void> {
    if (this.#partySocket && this.#hasGivenUp) {
      const deadSocket = this.#partySocket;
      this.#clearCurrentSocket();
      deadSocket.close();
    }

    if (this.#partySocket) {
      return;
    }

    const args = { socketUrl: this.#socketUrl };
    this.#emitter.emit('socket.connect.pending', { args });

    installMessageEventPolyfill();
    // PartySocket calls the protocols provider before every connection attempt, including reconnects.
    this.#partySocket = new WebSocket(this.#socketUrl, this.#getProtocols, this.#socketOptions);

    const socket = this.#partySocket;
    this.#lastRetryCount = socket.retryCount;
    this.#hasGivenUp = false;

    let handover: 'none' | 'closing' | 'reopening' = 'none';

    socket.addEventListener('open', () => {
      const reconnected = this.#disconnectEmitted || this.#replaced || handover === 'reopening';
      this.#lastRetryCount = socket.retryCount;
      this.#disconnectEmitted = false;
      this.#replaced = false;
      handover = 'none';
      this.#startHibernationHeartbeat();
      this.#cancelHandover();
      this.#cancelHandover = scheduleSessionHandover({
        session: this.#session,
        handshakeToken: this.#handshakeToken,
        currentToken: () => this.#token,
        // partysocket resets its retry counter here, so the new connection opens without a back-off delay.
        reconnect: () => {
          handover = 'closing';
          socket.reconnect();
        },
      });
      this.#emitter.emit('socket.connect.resolved', { args });
      if (reconnected) {
        this.#emitter.emit('socket.reconnect.resolved', { args });
      }
    });

    socket.addEventListener('error', (error) => {
      this.#emitter.emit('socket.connect.resolved', { args, error });
    });

    socket.addEventListener('close', () => {
      if (socket !== this.#partySocket) {
        return;
      }

      /*
       * Keep the reference: partysocket reconnects this same instance on its own, and the 'open' listener
       * restarts the heartbeat. Dropping it here made the next connect() open a second socket while this one
       * kept reconnecting in the background, never to be closed.
       */
      this.#clearHibernationHeartbeat();
      this.#cancelHandover();
      if (handover === 'closing') {
        handover = 'reopening';

        return;
      }
      this.#trackGiveUp(socket);

      if (!this.#disconnectEmitted) {
        this.#disconnectEmitted = true;
        this.#emitter.emit('socket.disconnect.resolved', { args });
      }
    });

    socket.addEventListener('message', this.#handleMessage);
  }

  async #handleConnectSocket(): Result<void> {
    try {
      await this.#initializeSocket();

      return {};
    } catch (error) {
      return { error: new NovuError('Failed to initialize the PartySocket', error) };
    }
  }

  async #handleDisconnectSocket(): Result<void> {
    try {
      const socket = this.#partySocket;
      this.#clearCurrentSocket();
      socket?.close();
      this.#replaced = false;

      // A drop already reported this outage; the socket was only reconnecting
      if (socket && !this.#disconnectEmitted) {
        this.#emitter.emit('socket.disconnect.resolved', { args: { socketUrl: this.#socketUrl } });
      }
      this.#disconnectEmitted = false;

      return {};
    } catch (error) {
      return { error: new NovuError('Failed to disconnect from the PartySocket', error) };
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
    const socket = this.#partySocket;
    if (!socket) {
      return {};
    }

    try {
      // A dropped socket waits out partysocket's back-off and ignores reconnect() until then, so replace it.
      if (socket.readyState !== WebSocket.OPEN) {
        this.#clearCurrentSocket();
        socket.close();
        this.#replaced = true;

        return this.#handleConnectSocket();
      }
      socket.reconnect();

      return {};
    } catch (error) {
      return { error: new NovuError('Failed to reconnect the PartySocket', error) };
    }
  }

  async disconnect(): Result<void> {
    if (this.#partySocket) {
      return this.#handleDisconnectSocket();
    }
    // NovuProvider unmount disconnects; that must not sign anyone in.
    if (this.#session?.isSignedOut) {
      return {};
    }

    return this.callWithSession(this.#handleDisconnectSocket.bind(this));
  }
}
