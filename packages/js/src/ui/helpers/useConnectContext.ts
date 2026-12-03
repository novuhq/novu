import { createEffect, createMemo } from 'solid-js';
import type { ConnectionMode } from '../../channel-connections/types';
import { warnOnce } from '../../session/identity';
import type { Context } from '../../types';
import { useNovu } from '../context';
import { type SignedInIdentity, useSignedInIdentity } from './useSignedInIdentity';

type ConnectContextProps = { context?: Context; contextHash?: string; connectionMode?: ConnectionMode };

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

export const useConnectContext = (component: string, props: ConnectContextProps) => {
  const novu = useNovu();
  const identity = useSignedInIdentity();
  const isTokenSession = () => identity().kind === 'token';
  const context = () => (isTokenSession() ? undefined : (props.context ?? identity().context));
  const contextHash = () => (isTokenSession() ? undefined : (props.contextHash ?? novu().contextHash));
  const isMisconfigured = createMemo(
    () =>
      props.connectionMode === 'shared' &&
      identity().subscriberId !== undefined &&
      identity().contextKeys.length === 0 &&
      !context()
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

  return { identity, context, contextHash, isMisconfigured };
};
