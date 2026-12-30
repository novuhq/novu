import { InboxService } from '../api';
import { NovuEventEmitter } from '../event-emitter';
import type {
  ArchivedArgs,
  CompleteArgs,
  DeletedArgs,
  ListNotificationsArgs,
  ListNotificationsResponse,
  Notification,
  ReadArgs,
  RevertArgs,
  SeenArgs,
  SnoozeArgs,
  UnarchivedArgs,
  UnreadArgs,
  UnsnoozeArgs,
} from '../notifications';
import { ensureNotificationInstance } from '../notifications/helpers';
import type { InboxNotification, NotificationChanges, NotificationFilter, TagsFilter } from '../types';
import {
  areDataEqual,
  areTagsEqual,
  checkBasicFilters,
  checkNotificationMatchesFilter,
  checkNotificationTagFilter,
  isSameFilter,
} from '../utils/notification-utils';
import { InMemoryCache } from './in-memory-cache';
import type { Cache } from './types';

const excludeEmpty = ({
  tags,
  data,
  read,
  archived,
  snoozed,
  seen,
  severity,
  limit,
  offset,
  after,
  createdGte,
  createdLte,
}: ListNotificationsArgs) =>
  Object.entries({ tags, data, read, archived, snoozed, seen, severity, limit, offset, after, createdGte, createdLte })
    .filter(([_, value]) => value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0))
    .reduce((acc, [key, value]) => {
      // @ts-expect-error
      acc[key] = value;

      return acc;
    }, {});

const getCacheKey = ({
  tags,
  data,
  read,
  archived,
  snoozed,
  seen,
  severity,
  limit,
  offset,
  after,
  createdGte,
  createdLte,
}: ListNotificationsArgs): string => {
  return JSON.stringify(
    excludeEmpty({ tags, data, read, archived, snoozed, seen, severity, limit, offset, after, createdGte, createdLte })
  );
};

const getFilterKey = ({
  tags,
  data,
  read,
  archived,
  snoozed,
  seen,
  severity,
  createdGte,
  createdLte,
}: Pick<
  ListNotificationsArgs,
  'tags' | 'data' | 'read' | 'archived' | 'snoozed' | 'seen' | 'severity' | 'createdGte' | 'createdLte'
>): string => {
  return JSON.stringify(excludeEmpty({ tags, data, read, archived, snoozed, seen, severity, createdGte, createdLte }));
};

const getFilter = (key: string): NotificationFilter => {
  return JSON.parse(key);
};

// Each action has a `pending` event, when the user does it, and a `resolved` event, when the server has answered.
// these actions should update the notification in the cache
const updateActions = [
  'notification.read',
  'notification.unread',
  'notification.seen',
  'notification.complete_action',
  'notification.revert_action',
  'notifications.read_all',
  'notifications.seen_all',
] as const;

// these actions should remove the notification from the cache
const removeActions = [
  'notification.archive',
  'notification.unarchive',
  'notification.snooze',
  'notification.unsnooze',
  'notification.delete',
  'notifications.archive_all',
  'notifications.archive_all_read',
  'notifications.delete_all',
] as const;

// Union type for all possible args in notification events
type NotificationEventArgs =
  | ReadArgs
  | UnreadArgs
  | ArchivedArgs
  | UnarchivedArgs
  | DeletedArgs
  | SeenArgs
  | SnoozeArgs
  | UnsnoozeArgs
  | CompleteArgs
  | RevertArgs
  | { tags?: TagsFilter; data?: Record<string, unknown> } // for bulk operations
  | { notificationIds: string[] } // for seen_all operations
  | Record<string, never>; // for empty args

/** Whether the change brought the notification into the list of `filter`. */
const hasEntered = (notification: Notification, changes: NotificationChanges, filter: NotificationFilter): boolean => {
  const flags = Object.entries(changes).filter(([, value]) => typeof value === 'boolean');
  const before: Notification = Object.assign(
    { ...notification },
    ...flags.map(([field, value]) => ({ [field]: !value }))
  );
  const severities = [filter.severity ?? []].flat();

  return (
    !checkBasicFilters(before, filter) &&
    checkNotificationMatchesFilter(notification, filter) &&
    (severities.length === 0 || severities.includes(notification.severity))
  );
};

/** Whether the change can bring notifications into the list of `filter`. */
const canEnter = (changes: NotificationChanges, { seen, read, archived, snoozed }: NotificationFilter): boolean => {
  const wanted = { isSeen: seen, isRead: read, isArchived: archived, isSnoozed: snoozed };
  const fields = (Object.keys(wanted) as Array<keyof typeof wanted>).filter(
    (field) => wanted[field] !== undefined && changes[field] !== undefined
  );

  return fields.length > 0 && fields.every((field) => wanted[field] === changes[field]);
};

/** The API does not list more in one request. */
const MAX_LIMIT = 100;

/** A change that the API or another client made. Without `changes`, the notifications were deleted. */
export type RemoteChange = {
  notificationIds: string[];
  changes?: NotificationChanges;
  /** The notification after the change, to add it to a list that it enters. */
  notification?: Notification;
};

export class NotificationsCache {
  #emitter: NovuEventEmitter;
  #inboxService: InboxService;
  /**
   * The key is the stringified notifications filter, the values are the paginated notifications.
   */
  #cache: Cache<ListNotificationsResponse>;
  #lastChangedIds?: string[];
  /** For each list, the ids of the change that it was last loaded again for, and its pages at that time. */
  #reloads = new Map<string, { notificationIds: string[]; pages: Array<ListNotificationsResponse | undefined> }>();
  /** For each list request that is running, the ids that `applyChange` got in the meantime. */
  #changedWhileLoading = new Set<Set<string>>();
  /** How many of the user's own actions the server has not answered yet. */
  private runningActions = 0;
  /** Who waits for these answers. */
  private readonly waiting: Array<() => void> = [];
  /** The next pages that `refill` is loading, by filter. */
  private readonly refills = new Map<string, Promise<ListNotificationsResponse | undefined>>();

  constructor({ emitter, inboxService }: { emitter: NovuEventEmitter; inboxService: InboxService }) {
    this.#emitter = emitter;
    this.#inboxService = inboxService;
    // Before the handlers below, so that a list that they update already waits for the action.
    [...updateActions, ...removeActions].forEach((action) => {
      this.#emitter.on(`${action}.pending`, () => {
        this.runningActions += 1;
      });
      this.#emitter.on(`${action}.resolved`, () => {
        this.runningActions = Math.max(0, this.runningActions - 1);
        this.waiting.splice(0).forEach((resolve) => resolve());
      });
    });
    updateActions.forEach((action) => {
      this.#emitter.on(`${action}.pending`, this.handleNotificationEvent());
      this.#emitter.on(`${action}.resolved`, this.handleNotificationEvent());
    });
    removeActions.forEach((action) => {
      this.#emitter.on(`${action}.pending`, this.handleNotificationEvent({ remove: true }));
    });
    this.#cache = new InMemoryCache();
  }

  #toNotificationInstance = (notification: Notification | InboxNotification): Notification => {
    return ensureNotificationInstance({
      notification,
      emitter: this.#emitter,
      inboxService: this.#inboxService,
    });
  };

  #normalizeNotifications = (notifications: Array<Notification | InboxNotification>): Notification[] => {
    return notifications.map((notification) => this.#toNotificationInstance(notification));
  };

  private syncNotificationInBucket = (key: string, data: Notification | InboxNotification): boolean => {
    const notification = this.#toNotificationInstance(data);
    const notificationsResponse = this.#cache.get(key);
    if (!notificationsResponse) {
      return false;
    }

    const bucketFilter = getFilter(key);
    const matchesFilter =
      checkBasicFilters(notification, bucketFilter) && checkNotificationTagFilter(notification.tags, bucketFilter.tags);
    const index = notificationsResponse.notifications.findIndex((el) => el.id === notification.id);
    const existsInBucket = index !== -1;

    if (matchesFilter && existsInBucket) {
      const updatedNotifications = [...notificationsResponse.notifications];
      updatedNotifications[index] = notification;

      this.#cache.set(key, { ...notificationsResponse, notifications: updatedNotifications });

      return true;
    }

    if (!matchesFilter && existsInBucket) {
      return this.removeNotification(key, notification);
    }

    return false;
  };

  private removeNotification = (key: string, data: Pick<Notification, 'id'>): boolean => {
    const notificationsResponse = this.#cache.get(key);
    if (!notificationsResponse) {
      return false;
    }

    const index = notificationsResponse.notifications.findIndex((el) => el.id === data.id);
    if (index === -1) {
      return false;
    }

    const newNotifications = [...notificationsResponse.notifications];
    newNotifications.splice(index, 1);

    this.#cache.set(key, {
      ...notificationsResponse,
      notifications: newNotifications,
    });

    return true;
  };

  private getEventNotifications = (
    { data, args }: { data?: unknown; args?: NotificationEventArgs },
    { remove }: { remove: boolean }
  ): Notification[] => {
    if (data !== undefined && data !== null) {
      const items = Array.isArray(data) ? data : [data];

      return items.every((item) => typeof item === 'object' && 'id' in item) ? this.#normalizeNotifications(items) : [];
    }

    if (!remove || !args) {
      return [];
    }

    if ('notification' in args && args.notification) {
      return [this.#toNotificationInstance(args.notification)];
    }

    return this.#cache
      .keys()
      .flatMap((key) => this.#cache.get(key)?.notifications ?? [])
      .filter(({ id }) => 'notificationId' in args && id === args.notificationId);
  };

  private handleNotificationEvent =
    ({ remove }: { remove: boolean } = { remove: false }) =>
    (event: { data?: unknown; args?: NotificationEventArgs }): void => {
      const notifications = this.getEventNotifications(event, { remove });
      if (notifications.length === 0) {
        return;
      }

      const uniqueFilterKeys = new Set<string>();
      this.#cache.keys().forEach((key) => {
        notifications.forEach((notification) => {
          let isNotificationFound = false;
          if (remove) {
            isNotificationFound = this.removeNotification(key, notification);
          } else {
            isNotificationFound = this.syncNotificationInBucket(key, notification);
          }

          if (isNotificationFound) {
            uniqueFilterKeys.add(getFilterKey(getFilter(key)));
          }
        });
      });

      uniqueFilterKeys.forEach((key) => {
        const notificationsResponse = this.getAggregated(getFilter(key));

        this.#emitter.emit('notifications.list.updated', {
          data: notificationsResponse,
        });
      });
    };

  private getAggregated(filter: NotificationFilter): ListNotificationsResponse {
    const cacheKeys = this.#cache.keys().filter((key) => {
      const parsedFilter = getFilter(key);

      return isSameFilter(parsedFilter, filter);
    });

    const uniqueNotifications = new Map<string, Notification>();
    let hasMore = false;

    for (const key of cacheKeys) {
      const cachedResponse = this.#cache.get(key);
      if (!cachedResponse) {
        continue;
      }

      hasMore = cachedResponse.hasMore;

      for (const notification of cachedResponse.notifications) {
        uniqueNotifications.set(notification.id, notification);
      }
    }

    return {
      hasMore,
      filter,
      notifications: Array.from(uniqueNotifications.values()),
    };
  }

  get(args: ListNotificationsArgs): ListNotificationsResponse | undefined {
    return this.#cache.get(getCacheKey(args));
  }

  has(args: ListNotificationsArgs): boolean {
    return this.#cache.get(getCacheKey(args)) !== undefined;
  }

  set(args: ListNotificationsArgs, data: ListNotificationsResponse): void {
    this.#cache.set(getCacheKey(args), {
      ...data,
      notifications: this.#normalizeNotifications(data.notifications),
    });
  }

  unshift(args: ListNotificationsArgs, notification: InboxNotification): void {
    const cacheKey = getCacheKey(args);
    const cachedData = this.#cache.get(cacheKey) || {
      hasMore: false,
      filter: getFilter(cacheKey),
      notifications: [],
    };

    const notificationInstance = this.#toNotificationInstance({ ...notification });

    const dedupedNotifications = cachedData.notifications.filter((n) => n.id !== notification.id);

    this.update(args, {
      ...cachedData,
      notifications: [notificationInstance, ...dedupedNotifications],
    });
  }

  update(args: ListNotificationsArgs, data: ListNotificationsResponse): void {
    this.set(args, data);
    const notificationsResponse = this.getAggregated(getFilter(getCacheKey(args)));
    this.#emitter.emit('notifications.list.updated', {
      data: notificationsResponse,
    });
  }

  /**
   * Sends a list request, and sends it again when a change overtook it: the answer can have what was there before.
   *
   * @internal
   */
  async load<T extends { data: Array<{ id: string }> }>(request: () => Promise<T>): Promise<T> {
    const changedIds = new Set<string>();
    this.#changedWhileLoading.add(changedIds);
    try {
      const response = await request();

      return response.data.some(({ id }) => changedIds.has(id)) ? await this.load(request) : response;
    } finally {
      this.#changedWhileLoading.delete(changedIds);
    }
  }

  /**
   * Brings the cached list of `filter` in step with a change made elsewhere: updates the notifications that stay in the
   * list, takes off the ones that left it, and adds the one that entered it. When this empties the last page although
   * the server has more, returns the next page to load.
   *
   * @internal
   */
  applyChange(change: RemoteChange, filter: NotificationFilter): ListNotificationsArgs | undefined {
    const { notificationIds } = change;
    // One change is applied to each list in turn. A list request that it started already has it.
    if (this.#lastChangedIds !== notificationIds) {
      this.#lastChangedIds = notificationIds;
      this.#changedWhileLoading.forEach((ids) => notificationIds.forEach((id) => ids.add(id)));
    }

    const keys = this.#cache.keys().filter((key) => isSameFilter(getFilter(key), filter));
    let isChanged = false;
    for (const key of keys) {
      for (const id of notificationIds) {
        isChanged = this.changeNotification(key, id, change.changes) || isChanged;
      }
    }
    isChanged = this.insertEntered(keys, change, filter) || isChanged;
    if (!isChanged) {
      return undefined;
    }

    const nextPage = this.takeEmptiedPage(filter);
    const list = this.getAggregated(filter);
    if (list.notifications.length > 0 || !nextPage) {
      this.#emitter.emit('notifications.list.updated', { data: list });
    }

    return nextPage;
  }

  /**
   * When the last loaded page of the list of `filter` is empty although the server has more, forgets that page and
   * returns the next page to load.
   */
  private takeEmptiedPage(filter: NotificationFilter): ListNotificationsArgs | undefined {
    const keys = this.#cache.keys().filter((key) => isSameFilter(getFilter(key), filter));
    let emptiedPage: ListNotificationsArgs | undefined;
    for (const key of keys.reverse()) {
      const page = this.#cache.get(key);
      if (!page?.hasMore || page.notifications.length > 0) {
        break;
      }

      this.#cache.remove(key);
      emptiedPage = JSON.parse(key);
    }
    const [last] = this.getAggregated(filter).notifications.slice(-1);

    return emptiedPage && { ...emptiedPage, offset: undefined, after: last?.id };
  }

  /**
   * Loads the next page when the user's own actions emptied the last loaded page of the list of `filter` and the server
   * has more, and returns the list. The actions change the list before the server has them, and until it does, the next
   * page brings back what they took off. So this waits for the server first.
   *
   * @internal
   */
  async refill(filter: NotificationFilter): Promise<ListNotificationsResponse | undefined> {
    // Not at once: `syncList` empties a list that it could not load, and then takes it out of the cache.
    await Promise.resolve();
    while (this.runningActions > 0) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }

    const key = getFilterKey(filter);
    const nextPage = this.takeEmptiedPage(filter);
    if (nextPage) {
      this.refills.set(
        key,
        this.loadNextPage(nextPage).finally(() => this.refills.delete(key))
      );
    }

    // Lists with the same filter share the page that the first of them loads.
    return this.refills.get(key);
  }

  private async loadNextPage(nextPage: ListNotificationsArgs): Promise<ListNotificationsResponse | undefined> {
    const { data, filter, hasMore } = await this.load(() => this.#inboxService.fetchNotifications(nextPage));
    this.update(nextPage, {
      filter,
      notifications: this.#normalizeNotifications(data),
      // An empty page is the last one, whatever the server says. Without this the list would ask for it forever.
      hasMore: hasMore && data.length > 0,
    });

    return this.getAll(nextPage);
  }

  private changeNotification(key: string, id: string, changes?: NotificationChanges): boolean {
    if (!changes) {
      return this.removeNotification(key, { id });
    }

    const notification = this.#cache.get(key)?.notifications.find((el) => el.id === id);
    const changedFields = Object.keys(changes) as Array<keyof NotificationChanges>;
    // The client that made the change already has it.
    if (!notification || changedFields.every((field) => notification[field] === changes[field])) {
      return false;
    }

    return this.syncNotificationInBucket(key, { ...notification, ...changes } as InboxNotification);
  }

  /**
   * The request that loads the list of `filter` again, when the change only has the ids of notifications that can enter
   * it. It asks for the loaded notifications and the ones that can enter, so that the list does not get shorter.
   *
   * @internal
   */
  startReload(change: RemoteChange, filter: NotificationFilter): ListNotificationsArgs | undefined {
    const { notificationIds, changes, notification } = change;
    // Another hook with the same filter gets the same event.
    const isStarted = this.#reloads.get(getFilterKey(filter))?.notificationIds === notificationIds;
    if (isStarted || !changes || notification || !canEnter(changes, filter)) {
      return undefined;
    }

    return this.getReload(notificationIds, filter);
  }

  /**
   * Shows the answer to the request of `startReload`, unless a later one overtook it. When the list changed in the
   * meantime, the answer can miss that, so this returns the request to send again.
   *
   * @internal
   */
  finishReload(
    { notificationIds }: RemoteChange,
    filter: NotificationFilter,
    data: ListNotificationsResponse
  ): ListNotificationsArgs | undefined {
    const firstPage = this.getFirstPage(filter);
    const reload = this.#reloads.get(getFilterKey(filter));
    if (!firstPage || reload?.notificationIds !== notificationIds) {
      return undefined;
    }

    const pages = this.getPages(filter);
    if (pages.length !== reload.pages.length || pages.some((page, index) => page !== reload.pages[index])) {
      return this.getReload(notificationIds, filter);
    }

    this.clear(filter);
    this.update(firstPage, data);

    return undefined;
  }

  private getReload(notificationIds: string[], filter: NotificationFilter): ListNotificationsArgs | undefined {
    const firstPage = this.getFirstPage(filter);
    const listedIds = new Set(this.getAggregated(filter).notifications.map(({ id }) => id));
    const missing = notificationIds.filter((id) => !listedIds.has(id)).length;
    if (!firstPage || missing === 0) {
      return undefined;
    }

    this.#reloads.set(getFilterKey(filter), { notificationIds, pages: this.getPages(filter) });

    return { ...firstPage, limit: Math.min(Math.max(listedIds.size, firstPage.limit ?? 0) + missing, MAX_LIMIT) };
  }

  private getPages(filter: NotificationFilter): Array<ListNotificationsResponse | undefined> {
    return this.#cache
      .keys()
      .filter((key) => isSameFilter(getFilter(key), filter))
      .map((key) => this.#cache.get(key));
  }

  private getFirstPage(filter: NotificationFilter): ListNotificationsArgs | undefined {
    return this.#cache
      .keys()
      .filter((key) => isSameFilter(getFilter(key), filter))
      .map((key): ListNotificationsArgs => JSON.parse(key))
      .find(({ after, offset }) => !after && !offset);
  }

  /** Adds a notification that the change brought into the list at its place by date, unless that is not loaded yet. */
  private insertEntered(keys: string[], { notification, changes }: RemoteChange, filter: NotificationFilter): boolean {
    const isListed = ({ id }: Notification) => id === notification?.id;
    if (
      !notification ||
      !changes ||
      this.getAggregated(filter).notifications.some(isListed) ||
      !hasEntered(notification, changes, filter)
    ) {
      return false;
    }

    for (const key of keys) {
      const page = this.#cache.get(key);
      const index = page?.notifications.findIndex(({ createdAt }) => createdAt < notification.createdAt) ?? -1;
      if (page && (index !== -1 || !page.hasMore)) {
        const notifications = [...page.notifications];
        notifications.splice(
          index === -1 ? notifications.length : index,
          0,
          this.#toNotificationInstance(notification)
        );
        this.#cache.set(key, { ...page, notifications });

        return true;
      }
    }

    return false;
  }

  getAll(args: ListNotificationsArgs): ListNotificationsResponse | undefined {
    if (this.has(args)) {
      return this.getAggregated({
        tags: args.tags,
        data: args.data,
        read: args.read,
        snoozed: args.snoozed,
        archived: args.archived,
        seen: args.seen,
        severity: args.severity,
        createdGte: args.createdGte,
        createdLte: args.createdLte,
      });
    }
  }

  /**
   * Get unique notifications based on specified filter fields.
   * The same tags and data can be applied to multiple filters which means that the same notification can be duplicated.
   */
  getUniqueNotifications({
    tags,
    read,
    data,
  }: Pick<ListNotificationsArgs, 'tags' | 'read' | 'data'>): Array<Notification> {
    const keys = this.#cache.keys();
    const uniqueNotifications = new Map<string, Notification>();

    keys.forEach((key) => {
      const filter = getFilter(key);

      if (areTagsEqual(tags, filter.tags) && areDataEqual(data, filter.data)) {
        const value = this.#cache.get(key);
        if (!value) {
          return;
        }

        value.notifications
          .filter((el) => typeof read === 'undefined' || read === el.isRead)
          .forEach((notification) => {
            uniqueNotifications.set(notification.id, notification);
          });
      }
    });

    return Array.from(uniqueNotifications.values());
  }

  clear(filter: NotificationFilter): void {
    this.#reloads.delete(getFilterKey(filter));
    const keys = this.#cache.keys();
    keys.forEach((key) => {
      if (isSameFilter(getFilter(key), filter)) {
        this.#cache.remove(key);
      }
    });
  }

  clearAll(): void {
    this.#reloads.clear();
    this.#cache.clear();
  }
}
