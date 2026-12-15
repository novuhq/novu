import type { Context, Novu } from '@novu/js';
import { useRef } from 'react';
import { useIsomorphicLayoutEffect } from './useIsomorphicLayoutEffect';

/**
 * Switches `novu` to a changed `context` or `contextHash` with `changeContext`, once per committed change: StrictMode's
 * repeated effects and abandoned renders switch nothing, and a new `novu` already starts in its own context.
 */
export const useSwitchContext = (novu: Novu, context: Context | undefined, contextHash: string | undefined) => {
  const applied = useRef({ novu, context, contextHash });
  useIsomorphicLayoutEffect(() => {
    const previous = applied.current;
    applied.current = { novu, context, contextHash };
    if (previous.novu === novu && (previous.context !== context || previous.contextHash !== contextHash)) {
      void novu.changeContext({ context: context ?? {}, contextHash });
    }
  }, [novu, context, contextHash]);
};
