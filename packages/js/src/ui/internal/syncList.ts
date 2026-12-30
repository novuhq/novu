import type { RemoteChange } from '../../cache/notifications-cache';
import type { ListNotificationsArgs, Notification } from '../../notifications';
import type { Novu } from '../../novu';
import type { NotificationFilter } from '../../types';

/** What archiving changes, for an event that only has the ids. */
export const ARCHIVED_CHANGES = { isSeen: true, isRead: true, isArchived: true };

/** A snoozed notification comes back as a received one when its snooze ends. This takes it off the snoozed list. */
export const endedSnooze = (notification: Notification): RemoteChange => ({
  notificationIds: [notification.id],
  changes: { isSnoozed: false },
  notification,
});

/**
 * Brings the loaded list of `filter` in step with a change that the API or another client made. When this empties its
 * last loaded page and the server has more, the next page is loaded. When notifications enter the list and the change has
 * only their ids, the loaded part of the list is loaded again.
 */
export const syncList = async (novu: Novu, change: RemoteChange, filter: NotificationFilter): Promise<void> => {
  const { notifications } = novu;
  const { cache } = notifications;
  const nextPage = cache.applyChange(change, filter);
  if (!nextPage) {
    let reload = cache.startReload(change, filter);
    while (reload) {
      const { data } = await notifications.list({ ...reload, useCache: false });
      reload = data && cache.finishReload(change, filter, data);
    }

    return;
  }

  await loadNextPage(novu, nextPage);
};

/** Loads the next page when the user's own actions emptied the last loaded page of the list and the server has more. */
export const refillList = (novu: Novu, filter: NotificationFilter): Promise<void> =>
  novu.notifications.cache.takeNextPage(filter).then((nextPage) => nextPage && loadNextPage(novu, nextPage));

const loadNextPage = async ({ notifications }: Novu, nextPage: ListNotificationsArgs): Promise<void> => {
  const { cache } = notifications;
  const { data } = await notifications.list({ ...nextPage, useCache: false });
  if (data) {
    // An empty page is the last one, whatever the server says. Without this the list would ask for it forever.
    cache.update(nextPage, { ...data, hasMore: data.hasMore && data.notifications.length > 0 });
  } else if (!nextPage.after && !cache.has(nextPage)) {
    // Nothing is left to show. The list stays out of the cache, so it is loaded when it is shown again.
    cache.update(nextPage, { filter: nextPage, notifications: [], hasMore: true });
    cache.clear(nextPage);
  }
};
