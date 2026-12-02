import type { Novu } from '@novu/js';
import { subscribeToIdentitySwitch } from '@novu/js/internal';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataRef } from './useDataRef';
import { useIsomorphicLayoutEffect } from './useIsomorphicLayoutEffect';

type IdentitySwitchHandlers = {
  /** Drops the previous identity's state. */
  reset?: () => void;
  /** Fetches the new identity's state. Not called for a replaced `novu`, whose own effects fetch. */
  refetch: () => void;
};

/**
 * Handles another subscriber or context signing in, either on `novu` (for example after a logout and login) or by
 * replacing `novu`. Returns `begin`: call it before a request touches any state. It returns `undefined` when this
 * render's `novu` is not the committed one (a callback saved before a switch), so the caller does nothing; otherwise
 * it returns `isCurrent`, and the caller drops the response unless it is still true.
 */
export const useIdentitySwitch = (
  novu: Novu,
  handlers: IdentitySwitchHandlers
): { begin: () => (() => boolean) | undefined } => {
  const handlersRef = useDataRef(handlers);
  // The committed client, not the rendered one: a render React abandons must not invalidate the client on screen.
  const committedNovuRef = useRef(novu);
  const generationRef = useRef(0);
  const [renderedNovu, setRenderedNovu] = useState(novu);

  if (renderedNovu !== novu) {
    setRenderedNovu(novu);
    handlers.reset?.();
  }

  useIsomorphicLayoutEffect(() => {
    committedNovuRef.current = novu;
  }, [novu]);

  useEffect(
    () =>
      subscribeToIdentitySwitch(novu, () => {
        generationRef.current += 1;
        handlersRef.current.reset?.();
        handlersRef.current.refetch();
      }),
    [novu, handlersRef]
  );

  const begin = useCallback(() => {
    if (committedNovuRef.current !== novu) {
      return undefined;
    }
    const generation = generationRef.current;

    return () => committedNovuRef.current === novu && generationRef.current === generation;
  }, [novu]);

  return { begin };
};
