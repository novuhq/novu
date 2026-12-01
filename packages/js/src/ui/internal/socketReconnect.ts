import type { Novu } from '../../novu';
import { isWebLocksSupported } from '../core/browser';
import { getIdentityKey } from './identity';

type Broadcaster = {
  callbacks: Set<() => void>;
  close: () => void;
};

const broadcasters = new WeakMap<Novu, Map<string, Broadcaster>>();

const openBroadcaster = (novu: Novu, identityKey: string): Broadcaster => {
  const callbacks = new Set<() => void>();
  const runAll = () => {
    novu.notifications.clearCache();
    for (const callback of [...callbacks]) {
      callback();
    }
  };
  const channel =
    typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(`nv_ws_reconnect:${identityKey}`);
  channel?.addEventListener('message', runAll);
  const socketIsSharedAcrossTabs = isWebLocksSupported();
  const off = novu.on('socket.reconnect.resolved', () => {
    runAll();
    if (socketIsSharedAcrossTabs) {
      channel?.postMessage(null);
    }
  });

  return {
    callbacks,
    close: () => {
      off();
      channel?.removeEventListener('message', runAll);
      channel?.close();
    },
  };
};

/**
 * Calls `onReconnect` after the socket reconnects, here or in another tab sharing it; each reconnect first clears
 * the notifications cache once, before the callbacks run, so a closed Inbox does not open on lists from before the outage.
 */
export function subscribeToSocketReconnect(novu: Novu, onReconnect: () => void): () => void {
  const identityKey = getIdentityKey(novu);
  if (identityKey === undefined) {
    return () => {};
  }

  let byIdentity = broadcasters.get(novu);
  if (!byIdentity) {
    byIdentity = new Map();
    broadcasters.set(novu, byIdentity);
  }
  let broadcaster = byIdentity.get(identityKey);
  if (!broadcaster) {
    broadcaster = openBroadcaster(novu, identityKey);
    byIdentity.set(identityKey, broadcaster);
  }
  const callback = () => onReconnect();
  broadcaster.callbacks.add(callback);

  const current = broadcaster;
  const instanceBroadcasters = byIdentity;

  return () => {
    current.callbacks.delete(callback);
    if (current.callbacks.size === 0 && instanceBroadcasters.get(identityKey) === current) {
      instanceBroadcasters.delete(identityKey);
      current.close();
    }
  };
}
