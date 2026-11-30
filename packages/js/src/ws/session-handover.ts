import { RENEWAL_COOLDOWN_MS } from '../session/session';
import type { SocketSession } from './base-socket';

/** The longest delay `setTimeout` keeps; a longer one fires at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export type CancelHandover = () => void;

export function scheduleSessionHandover({
  session,
  handshakeToken,
  currentToken,
  reconnect,
}: {
  session: SocketSession | undefined;
  handshakeToken: string | undefined;
  currentToken: () => string | undefined;
  reconnect: () => void;
}): CancelHandover {
  const firstRenewAt = session?.renewAt(handshakeToken);
  if (!session || firstRenewAt === undefined) {
    return () => {};
  }
  const currentTokenWasDueOnArrival = firstRenewAt <= Date.now() && currentToken() === handshakeToken;
  if (currentTokenWasDueOnArrival) {
    return () => {};
  }

  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const handOver = async () => {
    const token = currentToken();
    const notDueYet = token === handshakeToken && !session.isExpired(token);
    if (notDueYet) {
      arm();

      return;
    }
    if (session.isExpired(token)) {
      await session.refresh().catch(() => undefined);
    }
    if (cancelled) {
      return;
    }
    if (currentToken() !== handshakeToken) {
      reconnect();
    } else {
      timer = setTimeout(() => void handOver(), RENEWAL_COOLDOWN_MS);
    }
  };

  const arm = () => {
    const renewAt = session.renewAt(handshakeToken);
    if (renewAt === undefined) {
      return;
    }
    const delay = renewAt - Date.now();
    timer = delay > MAX_TIMEOUT_MS ? setTimeout(arm, MAX_TIMEOUT_MS) : setTimeout(() => void handOver(), delay);
  };
  arm();

  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
