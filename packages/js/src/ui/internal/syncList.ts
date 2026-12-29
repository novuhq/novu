import type { RemoteChange } from '../../cache/notifications-cache';
import type { Novu } from '../../novu';
import type { NotificationFilter } from '../../types';

/** What archiving changes, for an event that only has the ids. */
export const ARCHIVED_CHANGES = { isSeen: true, isRead: true, isArchived: true };

/**
 * Brings the loaded list of `filter` in step with a change that the API or another client made. When this empties its
 * last loaded page and the server has more, the next page is loaded.
 */
export const syncList = async (novu: Novu, change: RemoteChange, filter: NotificationFilter): Promise<void> => {
  const { notifications } = novu;
  const { cache } = notifications;
  const nextPage = cache.applyChange(change, filter);
  if (!nextPage) {
    return;
  }

  const { data } = await notifications.list({ ...nextPage, useCache: false });
  if (data) {
    cache.update(nextPage, data);
  } else if (!nextPage.after && !cache.has(nextPage)) {
    // Nothing is left to show. The list stays out of the cache, so it is loaded when it is shown again.
    cache.update(nextPage, { filter: nextPage, notifications: [], hasMore: true });
    cache.clear(nextPage);
  }
};
