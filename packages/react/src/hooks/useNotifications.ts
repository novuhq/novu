import { checkNotificationMatchesFilter, isSameFilter, Notification, NotificationFilter, NovuError } from '@novu/js';
import { ARCHIVED_CHANGES, endedSnooze, syncList } from '@novu/js/internal';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataRef } from './internal/useDataRef';
import { useIdentitySwitch } from './internal/useIdentitySwitch';
import { useSocketReconnect } from './internal/useSocketReconnect';
import { useWebSocketEvent } from './internal/useWebsocketEvent';
import { useNovu, useRealtime } from './NovuProvider';

/**
 * Props for the useNotifications hook.
 *
 * @example
 * ```tsx
 * // Get unread notifications
 * const { notifications } = useNotifications({
 *   read: false
 * });
 *
 * // Get unseen notifications with specific tags
 * const { notifications } = useNotifications({
 *   seen: false,
 *   tags: ['important']
 * });
 *
 * // Get notifications (auto-updates in real time when new notifications arrive)
 * const { notifications } = useNotifications({
 *   read: false
 * });
 *
 * // Get notifications from a specific time period
 * const { notifications } = useNotifications({
 *   createdGte: 1704067200000,
 *   createdLte: 1735689599999
 * });
 *
 * // Opt out of the built-in realtime updates and drive them yourself
 * const { notifications, refetch } = useNotifications({
 *   read: false,
 *   realtime: false,
 * });
 * ```
 */
export type UseNotificationsProps = {
  tags?: NotificationFilter['tags'];
  data?: NotificationFilter['data'];
  read?: NotificationFilter['read'];
  archived?: NotificationFilter['archived'];
  snoozed?: NotificationFilter['snoozed'];
  seen?: NotificationFilter['seen'];
  severity?: NotificationFilter['severity'];
  createdGte?: NotificationFilter['createdGte'];
  createdLte?: NotificationFilter['createdLte'];
  limit?: number;
  /**
   * When `false`, disables the WebSocket subscriptions that add newly
   * received notifications to the list and apply what the API or another
   * client changed, such as read, snoozed, archived or deleted
   * notifications. Built-in mutations like
   * `readAll`, `seenAll`, `archiveAll`, and `archiveAllRead` continue to
   * update local state. Use this when you want to drive these updates yourself (e.g.
   * via your own `novu.on('notifications.notification_received', ...)`
   * handler combined with `refetch()`).
   *
   * When set, this prop takes precedence over the `realtime` config on
   * `<NovuProvider />`. When omitted, the provider value (default `true`) is used.
   */
  realtime?: boolean;
  onSuccess?: (data: Notification[]) => void;
  onError?: (error: NovuError) => void;
};

export type UseNotificationsResult = {
  notifications?: Notification[];
  error?: NovuError;
  isLoading: boolean;
  isFetching: boolean;
  hasMore: boolean;
  readAll: () => Promise<{
    data?: void | undefined;
    error?: NovuError | undefined;
  }>;
  seenAll: () => Promise<{
    data?: void | undefined;
    error?: NovuError | undefined;
  }>;
  archiveAll: () => Promise<{
    data?: void | undefined;
    error?: NovuError | undefined;
  }>;
  archiveAllRead: () => Promise<{
    data?: void | undefined;
    error?: NovuError | undefined;
  }>;
  refetch: () => Promise<void>;
  fetchMore: () => Promise<void>;
};

// With the cache, `list` returns every cached page of the filter; without it, only the requested page.
const appendPage = (shown: Notification[], page: Notification[]): Notification[] => {
  const pageIds = new Set(page.map((notification) => notification.id));

  return [...shown.filter((notification) => !pageIds.has(notification.id)), ...page];
};

export const useNotifications = (props?: UseNotificationsProps): UseNotificationsResult => {
  const {
    tags,
    data: dataFilter,
    read,
    archived = false,
    snoozed = false,
    seen,
    severity,
    createdGte,
    createdLte,
    limit = 10,
    realtime: propsRealtime,
    onSuccess,
    onError,
  } = props || {};
  const limitRef = useDataRef<number | undefined>(limit);
  const filterRef = useDataRef<NotificationFilter>({
    tags,
    data: dataFilter,
    read,
    archived,
    snoozed,
    seen,
    severity,
    createdGte,
    createdLte,
  });
  const novu = useNovu();
  const providerRealtime = useRealtime();
  const realtime = propsRealtime ?? providerRealtime;
  const [data, setData] = useState<Array<Notification>>();
  const [error, setError] = useState<NovuError>();
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const length = data?.length;
  const after = length ? data[length - 1].id : undefined;
  const afterRef = useDataRef<string | undefined>(after);
  const loadGenerationRef = useRef(0);

  useWebSocketEvent({
    event: 'notifications.notification_received',
    enabled: realtime,
    eventHandler: ({ result: notification }) => {
      const currentFilter = filterRef.current;
      const matches = checkNotificationMatchesFilter(notification, currentFilter);
      if (matches) {
        // the limit and after props are used to create a cache key
        // the first batch of notifications in the cache doesn't include the after prop and we want to push to the first batch
        const cacheKey = { ...currentFilter, limit: limitRef.current };
        novu.notifications.cache.unshift(cacheKey, notification);
      } else {
        void syncList(novu, endedSnooze(notification), currentFilter);
      }
    },
  });

  useWebSocketEvent({
    event: 'notifications.notification_archived',
    enabled: realtime,
    eventHandler: ({ result }) => void syncList(novu, { ...result, changes: ARCHIVED_CHANGES }, filterRef.current),
  });

  useWebSocketEvent({
    event: 'notifications.notification_deleted',
    enabled: realtime,
    eventHandler: ({ result }) => void syncList(novu, result, filterRef.current),
  });

  useWebSocketEvent({
    event: 'notifications.notification_updated',
    enabled: realtime,
    eventHandler: ({ result }) => void syncList(novu, result, filterRef.current),
  });

  const { begin } = useIdentitySwitch(novu, {
    reset: () => {
      setData(undefined);
      setHasMore(false);
      setError(undefined);
      setIsLoading(!novu.isSignedOut);
      setIsFetching(false);
    },
    refetch: () => void refetch(),
  });

  const fetchNotifications = useCallback(
    async (options?: { refetch: boolean }) => {
      const isCurrent = begin();
      if (!isCurrent) {
        return;
      }
      if (options?.refetch) {
        loadGenerationRef.current += 1;
        setError(undefined);
        setIsLoading(true);
        setIsFetching(false);
      }
      setIsFetching(true);
      const loadGeneration = loadGenerationRef.current;
      const cursor = options?.refetch ? undefined : afterRef.current;

      const response = await novu.notifications.list({ ...filterRef.current, limit, after: cursor });

      if (!isCurrent() || loadGeneration !== loadGenerationRef.current) {
        return;
      }

      if (response.error) {
        setError(response.error);
        onError?.(response.error);
        setIsLoading(false);
        setIsFetching(false);
      } else if (response.data) {
        const responseData = response.data;
        onSuccess?.(responseData.notifications);
        setData((shown) =>
          cursor && shown ? appendPage(shown, responseData.notifications) : responseData.notifications
        );
        setHasMore(responseData.hasMore);
        setIsLoading(false);
        setIsFetching(false);
      }
    },
    [novu, filterRef, afterRef, limit, onError, onSuccess, begin]
  );

  useEffect(() => {
    const listener = ({
      data,
    }: {
      data: { notifications: Notification[]; hasMore: boolean; filter: NotificationFilter };
    }) => {
      if (!data || !isSameFilter(filterRef.current, data.filter)) {
        return;
      }

      // the event is called with the list of all notifications cached matching the current filter
      setData(data.notifications);
      setHasMore(data.hasMore);
      if (data.hasMore && data.notifications.length === 0) {
        // the user's own actions took every loaded notification off the list, so load the next ones
        void fetchNotifications({ refetch: true });
      }
    };

    const cleanup = novu.on('notifications.list.updated', listener);

    return () => {
      cleanup();
    };
  }, [filterRef, novu, fetchNotifications]);

  useEffect(() => {
    novu.notifications.clearCache({ filter: filterRef.current });
    void fetchNotifications({ refetch: true });
  }, [filterRef, novu, JSON.stringify(filterRef.current), fetchNotifications]);

  const refetch = useCallback(() => {
    novu.notifications.clearCache({ filter: filterRef.current });
    return fetchNotifications({ refetch: true });
  }, [filterRef, novu, fetchNotifications]);

  useSocketReconnect(novu, () => void refetch(), realtime);

  const fetchMore = useCallback(async () => {
    if (!hasMore || isFetching) return;

    return fetchNotifications();
  }, [hasMore, isFetching, fetchNotifications]);

  const readAll = useCallback(async () => {
    return await novu.notifications.readAll({ tags: filterRef.current.tags, data: filterRef.current.data });
  }, [filterRef, novu]);

  const seenAll = useCallback(async () => {
    return await novu.notifications.seenAll({ tags: filterRef.current.tags, data: filterRef.current.data });
  }, [filterRef, novu]);

  const archiveAll = useCallback(async () => {
    return await novu.notifications.archiveAll({ tags: filterRef.current.tags, data: filterRef.current.data });
  }, [filterRef, novu]);

  const archiveAllRead = useCallback(async () => {
    return await novu.notifications.archiveAllRead({ tags: filterRef.current.tags, data: filterRef.current.data });
  }, [filterRef, novu]);

  return {
    readAll,
    seenAll,
    archiveAll,
    archiveAllRead,
    notifications: data,
    error,
    isLoading,
    isFetching,
    refetch,
    fetchMore,
    hasMore,
  };
};
