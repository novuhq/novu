import type { Novu } from '../../novu';
import type { NotificationFilter } from '../../types';

/**
 * Takes notifications that the API or another client archived or deleted off the loaded list of `filter`. When this
 * empties its last loaded page and the server has more, the next page is loaded.
 */
export const removeFromList = async (
  novu: Novu,
  {
    notificationIds,
    isArchived,
    filter,
  }: { notificationIds: string[]; isArchived: boolean; filter: NotificationFilter }
): Promise<void> => {
  if (isArchived && filter.archived) {
    return;
  }

  const { notifications } = novu;
  const { cache } = notifications;
  const nextPage = cache.removeByIds(notificationIds, filter);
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
