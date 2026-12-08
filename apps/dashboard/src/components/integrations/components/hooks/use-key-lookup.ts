import type { IEnvironment } from '@novu/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEnvironment } from '@/context/environment/hooks';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

const LOOKUP_DELAY_MS = 500;

export type KeyLookup<T> = { state: 'idle' } | { state: 'loading' } | ({ state: 'done' } & T);

type LookupOptions<T> = {
  /** Keys shorter than this are still being typed. */
  minLength: number;
  /** False skips the lookup, such as for a key that can't be looked up. */
  isEnabled: boolean;
  fetch: (key: string, environment: IEnvironment, signal: AbortSignal) => Promise<T>;
  /** The answer when the request itself failed. */
  onError: T;
};

/**
 * Looks up the key in the form with the provider, once it stops changing. An answer counts only for the key it was
 * asked with: as soon as the key in the form differs, the lookup reads as loading again.
 */
export function useKeyLookup<T extends object>(
  apiKey: string | undefined,
  { minLength, isEnabled, fetch, onError }: LookupOptions<T>
): KeyLookup<T> {
  const { currentEnvironment } = useEnvironment();
  const [answer, setAnswer] = useState<{ key: string; result: T }>();
  const liveKey = apiKey?.trim() ?? '';
  const settledKey = useDebouncedValue(liveKey, LOOKUP_DELAY_MS);
  // The latest callbacks, so callers can pass them inline without restarting the lookup.
  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!isEnabled || !currentEnvironment || settledKey.length < minLength) return;

    const controller = new AbortController();
    fetchRef
      .current(settledKey, currentEnvironment, controller.signal)
      .then((result) => setAnswer({ key: settledKey, result }))
      .catch(() => {
        // A newer key replaced this one; its own lookup reports.
        if (!controller.signal.aborted) setAnswer({ key: settledKey, result: onErrorRef.current });
      });

    return () => controller.abort();
  }, [settledKey, isEnabled, currentEnvironment, minLength]);

  return useMemo<KeyLookup<T>>(() => {
    if (!isEnabled || liveKey.length < minLength) return { state: 'idle' };
    if (answer?.key !== liveKey) return { state: 'loading' };

    return { state: 'done', ...answer.result };
  }, [answer, liveKey, isEnabled, minLength]);
}
