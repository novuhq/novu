import type { SessionRefresher } from '../api';
import type { SocketEventNames } from '../event-emitter';
import type { Result } from '../types';

export interface BaseSocketInterface {
  isSocketEvent(eventName: string): eventName is SocketEventNames;
  connect(): Result<void>;
  disconnect(): Result<void>;
  /**
   * Closes the open socket and opens it again on the current session, renewing an expired token first. Use it when
   * the connection may have died without a close event, for example when a mobile app comes back to the foreground
   * or a browser comes back online. Listeners see `socket.disconnect.resolved`, then `socket.connect.resolved`.
   * Does nothing when no socket is open, so it never opens one nobody listens to.
   */
  reconnect(): Result<void>;
}

/** What a socket needs from the session: the socket server checks the token only when a connection opens. */
export type SocketSession = {
  isExpired: (token: string | undefined) => boolean;
  renewAt: (token: string | undefined) => number | undefined;
  refresh: SessionRefresher;
  /** False once another session replaced the token's, or after a sign-out, so the socket must not open with it. */
  isCurrentToken: (token: string) => boolean;
  isSignedOut: boolean;
};
