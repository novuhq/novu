import type { Novu } from '@novu/js';
import { subscribeToIdentitySwitch } from '@novu/js/internal';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataRef } from './useDataRef';

type IdentitySwitchHandlers = {
  /** Drops the previous identity's state. */
  reset?: () => void;
  /** Fetches the new identity's state. Not called for a replaced `novu`, whose own effects fetch. */
  refetch: () => void;
};

/**
 * Handles another subscriber or context signing in, either on `novu` (for example after a logout and login) or by
 * replacing `novu`. Returns `begin`: call it when a request starts, and drop the response unless the returned
 * `isCurrent()` is still true, so a response of a previous identity never lands. `begin` belongs to the render's
 * `novu`, so a callback saved before `novu` was replaced never counts as current.
 */
export const useIdentitySwitch = (novu: Novu, handlers: IdentitySwitchHandlers): { begin: () => () => boolean } => {
  const handlersRef = useDataRef(handlers);
  const latestNovuRef = useDataRef(novu);
  const generationRef = useRef(0);
  const [renderedNovu, setRenderedNovu] = useState(novu);

  if (renderedNovu !== novu) {
    setRenderedNovu(novu);
    handlers.reset?.();
  }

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
    const generation = generationRef.current;

    return () => latestNovuRef.current === novu && generationRef.current === generation;
  }, [novu, latestNovuRef]);

  return { begin };
};
