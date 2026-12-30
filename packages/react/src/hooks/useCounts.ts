import {
  checkNotificationMatchesFilter,
  isSameFilter,
  NOTIFICATION_COUNT_SYNC_EVENTS,
  Notification,
  NotificationFilter,
  NovuError,
} from '@novu/js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataRef } from './internal/useDataRef';
import { useIdentitySwitch } from './internal/useIdentitySwitch';
import { useSocketReconnect } from './internal/useSocketReconnect';
import { useWebSocketEvent } from './internal/useWebsocketEvent';
import { useNovu, useRealtime } from './NovuProvider';

type Count = {
  count: number;
  filter: NotificationFilter;
};

/**
 * Props for the useCounts hook.
 *
 * @example
 * ```tsx
 * // Count unread notifications
 * const { counts } = useCounts({
 *   filters: [{ read: false }]
 * });
 *
 * // Count unseen notifications with specific tags
 * const { counts } = useCounts({
 *   filters: [{ seen: false, tags: ['important'] }]
 * });
 *
 * // Count seen but unread notifications
 * const { counts } = useCounts({
 *   filters: [{ seen: true, read: false }]
 * });
 *
 * // Opt out of the built-in realtime count updates and drive them yourself
 * const { counts, refetch } = useCounts({
 *   filters: [{ read: false }],
 *   realtime: false,
 * });
 * ```
 */
export type UseCountsProps = {
  filters: NotificationFilter[];
  /**
   * When `false`, disables the WebSocket subscriptions that auto-resync
   * counts on `notifications.notification_received`,
   * `notifications.unread_count_changed` and
   * `notifications.unseen_count_changed`. The filter-driven fetch and
   * `refetch()` keep working. Use alongside
   * `useNotifications({ realtime: false })` when you drive live updates
   * yourself.
   *
   * When set, this prop takes precedence over the `realtime` config on
   * `<NovuProvider />`. When omitted, the provider value (default `true`) is used.
   */
  realtime?: boolean;
  onSuccess?: (data: Count[]) => void;
  onError?: (error: NovuError) => void;
};

export type UseCountsResult = {
  counts?: Count[];
  error?: NovuError;
  isLoading: boolean; // initial loading
  isFetching: boolean; // the request is in flight
  refetch: () => Promise<void>;
};

export const useCounts = (props: UseCountsProps): UseCountsResult => {
  const { filters, realtime: propsRealtime, onSuccess, onError } = props;
  const novu = useNovu();
  const { notifications } = novu;
  const providerRealtime = useRealtime();
  const realtime = propsRealtime ?? providerRealtime;
  const filtersRef = useDataRef<NotificationFilter[]>(filters);
  const onSuccessRef = useDataRef(onSuccess);
  const onErrorRef = useDataRef(onError);
  const syncGenerationRef = useRef(0);
  const [error, setError] = useState<NovuError>();
  const [counts, setCounts] = useState<Count[]>();
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);

  const { begin } = useIdentitySwitch(novu, {
    reset: () => {
      setCounts(undefined);
      setError(undefined);
      setIsLoading(!novu.isSignedOut);
      setIsFetching(false);
    },
    refetch: () => void sync(),
  });

  const sync = useCallback(
    async (notification?: Notification, overrideFilters?: NotificationFilter[]) => {
      const currentFilters = overrideFilters || filtersRef.current;
      const existingCounts = currentFilters.map((filter) => ({ count: 0, filter }));
      let countFiltersToFetch: NotificationFilter[] = [];

      if (notification) {
        countFiltersToFetch = currentFilters.filter((filter) => checkNotificationMatchesFilter(notification, filter));
      } else {
        countFiltersToFetch = currentFilters;
      }

      if (countFiltersToFetch.length === 0) {
        return;
      }

      const isCurrent = begin();
      if (!isCurrent) {
        return;
      }
      const generation = ++syncGenerationRef.current;
      setIsFetching(true);

      const countsRes = await notifications.count({ filters: countFiltersToFetch });

      if (!isCurrent() || generation !== syncGenerationRef.current) {
        return;
      }

      setIsFetching(false);
      setIsLoading(false);

      const { data, error } = countsRes;
      if (error || !data) {
        if (error) {
          setError(error);
          onErrorRef.current?.(error);
        }

        return;
      }

      onSuccessRef.current?.(data.counts);

      setCounts((oldCounts) => {
        const newCounts: Count[] = [];
        const countsReceived = data.counts;

        for (let i = 0; i < existingCounts.length; i++) {
          const existingFilter = existingCounts[i].filter;
          const countReceived = countsReceived.find((c) => isSameFilter(c.filter, existingFilter));
          const count = countReceived || oldCounts?.[i];
          if (count) {
            newCounts.push(count);
          }
        }

        return newCounts;
      });
    },
    [notifications, filtersRef, onErrorRef, onSuccessRef, begin]
  );

  useWebSocketEvent({
    event: 'notifications.notification_received',
    enabled: realtime,
    eventHandler: (data) => {
      void sync(data.result);
    },
  });

  useWebSocketEvent({
    event: 'notifications.unread_count_changed',
    enabled: realtime,
    eventHandler: () => {
      void sync();
    },
  });

  useWebSocketEvent({
    event: 'notifications.unseen_count_changed',
    enabled: realtime,
    eventHandler: () => {
      if (filtersRef.current.some(({ seen }) => seen !== undefined)) {
        void sync();
      }
    },
  });

  useEffect(() => {
    const cleanups = NOTIFICATION_COUNT_SYNC_EVENTS.map((event) =>
      novu.on(event, (payload) => {
        if ('error' in payload && payload.error) {
          return;
        }

        void sync();
      })
    );

    return () => cleanups.forEach((cleanup) => cleanup());
  }, [novu, sync]);

  useEffect(() => {
    setError(undefined);
    setIsLoading(true);
    setIsFetching(false);
    void sync(undefined, filters);
  }, [JSON.stringify(filters), sync]);

  const refetch = useCallback(async () => {
    await sync();
  }, [sync]);

  useSocketReconnect(novu, () => void sync(), realtime);

  return { counts, error, refetch, isLoading, isFetching };
};
