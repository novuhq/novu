import type { Novu } from '../../novu';
import type { NotificationFilter } from '../../types';

/**
 * Takes notifications that the API or another client archived or deleted off the loaded lists, or only off the one of
 * `filter`. When this empties the last loaded page of a list and the server has more, the next page is loaded.
 */
export const removeFromLists = async (
  novu: Novu,
  {
    notificationIds,
    isArchived,
    filter,
  }: { notificationIds: string[]; isArchived: boolean; filter?: NotificationFilter }
): Promise<void> => {
  const { notifications } = novu;
  const { cache } = notifications;
  const pagesToLoad = cache.removeByIds(notificationIds, { keepArchived: isArchived, filter });

  await Promise.all(
    pagesToLoad.map(async (args) => {
      const { data } = await notifications.list({ ...args, useCache: false });
      if (data) {
        cache.update(args, data);
      } else if (!args.after && !cache.has(args)) {
        // Nothing is left to show. The list stays out of the cache, so it is loaded when it is shown again.
        cache.update(args, { filter: args, notifications: [], hasMore: true });
        cache.clear(args);
      }
    })
  );
};
