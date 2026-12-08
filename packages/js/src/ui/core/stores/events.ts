import { Accessor, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import type { EventHandler, EventNames, Events, SocketEventNames } from '../../../event-emitter';
import type { Novu } from '../../../novu';
import {
  getIdentityKey,
  type IdentitySwitchHandlers,
  subscribeToIdentity,
  subscribeToIdentitySwitch,
} from '../../internal/identity';
import { subscribeToSocketReconnect } from '../../internal/socketReconnect';
import { isWebLocksSupported, requestLock } from '../browser';

/** Subscribes to a client event for as long as the owning reactive scope lives, following the current `Novu` instance. */
export const createNovuEventEffect = <E extends EventNames>(
  novu: Accessor<Novu>,
  event: E,
  eventHandler: EventHandler<Events[E]>
) => {
  createEffect(() => {
    const cleanup = novu().on(event, eventHandler);

    onCleanup(() => {
      cleanup();
    });
  });
};

/**
 * Returns `begin`: the `isCurrent` it returns stays true until the next reset, so work started before a sign-out or a
 * switch (a poll, a request) can drop its result.
 */
export const createIdentitySwitchEffect = (novu: Accessor<Novu>, handlers: IdentitySwitchHandlers) => {
  let generation = 0;
  createEffect(() => {
    onCleanup(
      subscribeToIdentitySwitch(novu(), {
        reset: () => {
          generation += 1;
          handlers.reset();
        },
        refetch: handlers.refetch,
      })
    );
  });

  return () => {
    const started = generation;

    return () => generation === started;
  };
};

/** The current identity key (`getIdentityKey`), re-read on every sign-in; a renewal for the same identity does not notify. */
export const createIdentityKey = (novu: Accessor<Novu>) => {
  const [sessionVersion, setSessionVersion] = createSignal(0);
  createEffect(() => {
    onCleanup(subscribeToIdentity(novu(), () => setSessionVersion((version) => version + 1)));
  });

  return createMemo(() => {
    sessionVersion();

    return getIdentityKey(novu());
  });
};

export const createSocketReconnectEffect = (novu: Accessor<Novu>, onReconnect: () => void) => {
  const identityKey = createIdentityKey(novu);
  createEffect(() => {
    identityKey();
    onCleanup(subscribeToSocketReconnect(novu(), onReconnect));
  });
};

/**
 * Subscribes to a websocket event once per browser, not once per tab: the tab holding the web lock listens and
 * fans the event out to the others over a `BroadcastChannel`.
 */
export const createWebSocketEventEffect = <E extends SocketEventNames>(
  novu: Accessor<Novu>,
  webSocketEvent: E,
  onMessage: (args: Events[E]) => void
) => {
  const identityKey = createIdentityKey(novu);
  createEffect(() => {
    const currentNovu = novu();
    const currentIdentityKey = identityKey();
    if (currentIdentityKey === undefined) {
      return;
    }
    const channelName = `nv_ws_connection:${currentIdentityKey}:e=${webSocketEvent}`;

    const tabsChannel = new BroadcastChannel(channelName);
    const listener = (event: MessageEvent<Events[E]>) => {
      onMessage(event.data);
    };

    tabsChannel.addEventListener('message', listener);

    // When Web Locks are unavailable, requestLock runs the callback in every tab,
    // so each tab already receives the event through its own socket. Re-broadcasting
    // in that case would duplicate the event across tabs (count multiplied by tab
    // count). Only the exclusive lock owner should fan out to the other tabs.
    const shouldBroadcast = isWebLocksSupported();
    const updateReadCount: EventHandler<Events[E]> = (data) => {
      onMessage(data);
      if (shouldBroadcast) {
        tabsChannel.postMessage(data);
      }
    };

    let cleanup: (() => void) | undefined;
    const resolveLock = requestLock(channelName, () => {
      cleanup = currentNovu.on(webSocketEvent, updateReadCount);
    });

    onCleanup(() => {
      tabsChannel.removeEventListener('message', listener);
      tabsChannel.close();
      if (cleanup) {
        cleanup();
      }
      resolveLock();
    });
  });
};
