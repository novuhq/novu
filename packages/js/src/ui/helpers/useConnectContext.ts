import { createEffect, createMemo, on, untrack } from 'solid-js';
import type { ConnectionMode } from '../../channel-connections/types';
import { warnOnce } from '../../session/identity';
import type { Context } from '../../types';
import { SignedOutError } from '../../utils/errors';
import { buildDefaultConnectionIdentifier } from '../components/constants';
import { useNovu } from '../context';
import { createSignInState, isRefusedInDevelopment } from '../core/stores/events';
import { type SignedInIdentity, useSignedInIdentity } from './useSignedInIdentity';

type ConnectContextProps = {
  subscriberId?: string;
  connectionIdentifier?: string;
  context?: Context;
  contextHash?: string;
  connectionMode?: ConnectionMode;
};

const ignoredContextWarning = (component: string, identity: SignedInIdentity, props: ConnectContextProps) => {
  const ignored = (['context', 'contextHash'] as const).filter((name) => props[name] !== undefined);
  if (identity.kind !== 'token' || identity.subscriberId === undefined || !ignored.length) {
    return undefined;
  }
  const used = identity.contextKeys.length
    ? `the connection uses the session's context (${identity.contextKeys.join(', ')})`
    : 'the session has no context';

  return `[Novu] ${component}: ${ignored.join(', ')} ${ignored.length > 1 ? 'are' : 'is'} ignored with a token source; ${used}.`;
};

export const TOKEN_SHARED_CONTEXT_ADVICE =
  'Sign in with a token that carries a context (set context on NovuProvider so your token route can mint one).';

const missingSharedContextWarning = (component: string, identity: SignedInIdentity) => {
  const advice =
    identity.kind === 'token'
      ? TOKEN_SHARED_CONTEXT_ADVICE
      : `Provide it via the context prop on ${component} or on NovuProvider, or sign in with a token that carries a context.`;

  return `[Novu] ${component}: "context" is required when connectionMode is "shared". ${advice}`;
};

export type ConnectBlock = 'missingSharedContext' | 'subscriberTokenRequired';

type ConnectContextOptions = {
  defaultConnectionIdentifierPrefix?: string;
  onError: (error: unknown) => void;
};

export const useConnectContext = (
  component: string,
  props: ConnectContextProps,
  { defaultConnectionIdentifierPrefix, onError }: ConnectContextOptions
) => {
  const novu = useNovu();
  const identity = useSignedInIdentity();
  const signInState = createSignInState(novu);
  const isTokenSession = () => identity().kind === 'token';
  const connectionMode = () => props.connectionMode ?? 'subscriber';
  const subscriberId = () => props.subscriberId ?? identity().subscriberId;
  const context = () => (isTokenSession() ? undefined : (props.context ?? identity().context));
  const contextHash = () => (isTokenSession() ? undefined : (props.contextHash ?? novu().contextHash));
  const isSigningIn = () => signInState().kind === 'signingIn';
  const connectionIdentifier = () =>
    props.connectionIdentifier ??
    (defaultConnectionIdentifierPrefix === undefined
      ? undefined
      : buildDefaultConnectionIdentifier(defaultConnectionIdentifierPrefix, connectionMode(), subscriberId()));
  const isMisconfigured = createMemo(
    () =>
      props.connectionMode === 'shared' &&
      identity().subscriberId !== undefined &&
      identity().contextKeys.length === 0 &&
      !context()
  );

  const blockedBy = createMemo((): ConnectBlock | undefined => {
    if (isRefusedInDevelopment(signInState())) {
      return 'subscriberTokenRequired';
    }

    return isMisconfigured() ? 'missingSharedContext' : undefined;
  });

  const ensureSignedIn = (): boolean => {
    const state = signInState();
    switch (state.kind) {
      case 'active':
        return true;
      case 'signingIn':
        return false;
      case 'signedOut':
        onError(new SignedOutError());

        return false;
      case 'unavailable':
      case 'refused':
        void novu().signIn();

        return false;
      default: {
        const unhandled: never = state;

        return unhandled;
      }
    }
  };

  createEffect(
    on(signInState, (state) => {
      if (state.kind === 'unavailable' || state.kind === 'refused') {
        untrack(() => onError(state.error));
      }
    })
  );

  createEffect(() => {
    const warning = ignoredContextWarning(component, identity(), props);
    if (warning) {
      warnOnce(warning);
    }
  });

  createEffect(() => {
    if (isMisconfigured()) {
      console.warn(missingSharedContextWarning(component, identity()));
    }
  });

  return {
    identity,
    connectionMode,
    subscriberId,
    connectionIdentifier,
    context,
    contextHash,
    blockedBy,
    isSigningIn,
    ensureSignedIn,
  };
};
