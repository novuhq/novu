export enum WebSocketEventEnum {
  RECEIVED = 'notification_received',
  UNREAD = 'unread_count_changed',
  UNSEEN = 'unseen_count_changed',
  ARCHIVED = 'notification_archived',
  DELETED = 'notification_deleted',
  UPDATED = 'notification_updated',
  /** Live agent `AgentEventEnvelope` fan-out over the shared WS bus. */
  AGENT_EVENT = 'agent_event',
  /** Sent right before the server disconnects a socket whose session expired. */
  SESSION_EXPIRED = 'session_expired',
}
