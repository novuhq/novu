import { GetToken, Novu, NovuError, NovuOptions, StandardNovuOptions, TokenNovuOptions } from '@novu/js';
import { buildSubscriber } from '@novu/js/internal';
import { createContext, ReactNode, useContext, useEffect, useMemo, useRef } from 'react';
import type { IdentityProps } from '../utils/types';
import { useDataRef } from './internal/useDataRef';
import { useDisconnectReleasedNovu } from './internal/useDisconnectReleasedNovu';
import { useIsomorphicLayoutEffect } from './internal/useIsomorphicLayoutEffect';
import { useStableValue } from './internal/useStableValue';

export type NovuProviderProps = NovuOptions & {
  /**
   * When `false`, disables the WebSocket subscription that auto-injects
   * newly received notifications into the list and subscription that auto-resync
   * notification counts. Built-in mutations like
   * `readAll`, `seenAll`, `archiveAll`, and `archiveAllRead` continue to
   * update local state. Use this when you want to drive new-notification updates yourself (e.g.
   * via your own `novu.on('notifications.notification_received', ...)`
   * handler combined with `refetch()`). Defaults to `true`.
   */
  realtime?: boolean;
  children: ReactNode;
};

const NovuContext = createContext<{ novu: Novu | undefined; realtime: boolean }>({ novu: undefined, realtime: true });

/**
 * Opens one Novu client for its children. The hooks below it show the data of whoever is signed in, and refetch when
 * another subscriber or context signs in.
 *
 * On logout call `useNovu().signOut()`. When a user logs in or switches account without a reload, call
 * `useNovu().signIn()` (or remount `NovuProvider` or change its `key`). A token route that answers 401 or 403, or a `getToken` that returns
 * `null`, signs the client out the same way: the hooks and the Inbox show no data, the socket closes, and the token
 * route is not called again. The client stays signed out until `signIn()`.
 *
 * When the user switches organization, change `context`; no `key` is needed. The client stays the same and switches
 * with `novu.changeContext()`: with a token source, the new context's ids are sent to the token route, and the client
 * signs in again with a new session and socket. Any other option change creates a new client.
 */
export const NovuProvider = (props: NovuProviderProps) => <InternalNovuProvider {...props} />;

type InternalNovuProviderProps = IdentityProps &
  Pick<
    StandardNovuOptions,
    'backendUrl' | 'apiUrl' | 'socketUrl' | 'socketOptions' | 'useCache' | 'defaultSchedule'
  > & {
    realtime?: boolean;
    children: ReactNode;
  };

type TokenSource = { getToken: GetToken; tokenEndpoint?: never } | { tokenEndpoint: string; getToken?: never };

/**
 * @internal Should be used internally not to be exposed outside of the library
 */
export const InternalNovuProvider = (props: InternalNovuProviderProps) => {
  const applicationIdentifier = props.applicationIdentifier || '';
  // Compared by value: inline objects would otherwise create a new Novu instance, session and socket on every render
  const subscriberObj = useStableValue(
    buildSubscriber({ subscriberId: props.subscriberId, subscriber: props.subscriber })
  );
  const context = useStableValue(props.context);
  const socketOptions = useStableValue(props.socketOptions);

  const {
    children,
    subscriberHash,
    contextHash,
    backendUrl,
    apiUrl,
    socketUrl,
    useCache,
    defaultSchedule,
    realtime = true,
    tokenEndpoint,
  } = props;
  const getTokenRef = useDataRef(props.getToken);
  const hasGetToken = Boolean(props.getToken);
  // A server-rendered token is only good for the first session, so only the first Novu instance gets it.
  const initialToken = useRef(props.initialToken).current;
  const firstNovuCommitted = useRef(false);
  useEffect(() => {
    firstNovuCommitted.current = true;
  }, []);
  const tokenSource = useMemo((): TokenSource | undefined => {
    if (hasGetToken) {
      const getToken: GetToken = async (request) => {
        const latest = getTokenRef.current;
        if (!latest) {
          throw new NovuError('getToken was removed from the Novu provider', undefined);
        }

        return latest(request);
      };

      return { getToken };
    }

    return tokenEndpoint ? { tokenEndpoint } : undefined;
  }, [hasGetToken, tokenEndpoint]);

  // Only the first client takes `context` from here; later changes reach it through `changeContext` below.
  const identityAtCreation = useDataRef({ context, contextHash });
  const value = useMemo((): { novu: Novu; realtime: boolean } => {
    const { context, contextHash } = identityAtCreation.current;
    const common = { applicationIdentifier, backendUrl, apiUrl, socketUrl, socketOptions, useCache, defaultSchedule };
    const identityProps = { subscriber: subscriberObj, subscriberHash, contextHash };

    if (!tokenSource) {
      return { novu: new Novu({ ...common, ...identityProps, context } satisfies StandardNovuOptions), realtime };
    }

    const tokenOptions: TokenNovuOptions = {
      ...common,
      ...tokenSource,
      // Typed callers cannot pass context data with a token source; Novu drops and warns about it for the rest.
      context: context as TokenNovuOptions['context'],
      initialToken: firstNovuCommitted.current ? undefined : initialToken,
    };

    return {
      novu: new Novu({ ...tokenOptions, ...(identityProps as Record<keyof typeof identityProps, never>) }),
      realtime,
    };
  }, [
    tokenSource,
    initialToken,
    applicationIdentifier,
    subscriberHash,
    subscriberObj,
    backendUrl,
    apiUrl,
    socketUrl,
    socketOptions,
    useCache,
    realtime,
  ]);

  useDisconnectReleasedNovu(value.novu);

  // The committed client and context, so StrictMode's repeated effects and abandoned renders switch nothing.
  const applied = useRef({ novu: value.novu, context, contextHash });
  useIsomorphicLayoutEffect(() => {
    const previous = applied.current;
    applied.current = { novu: value.novu, context, contextHash };
    if (previous.novu === value.novu && (previous.context !== context || previous.contextHash !== contextHash)) {
      void value.novu.changeContext({ context: context ?? {}, contextHash });
    }
  }, [value.novu, context, contextHash]);

  return <NovuContext.Provider value={value}>{children}</NovuContext.Provider>;
};

export const useNovu = () => {
  const context = useContext(NovuContext);
  if (!context.novu) {
    throw new Error('useNovu must be used within a <NovuProvider />');
  }

  return context.novu;
};

export const useUnsafeNovu = () => {
  const context = useContext(NovuContext);

  return context.novu;
};

export const useRealtime = () => {
  const context = useContext(NovuContext);

  return context.realtime;
};
