import type { Novu } from '../../novu';

/**
 * Takes notifications that the API or another client archived or deleted off the loaded lists. A list that this
 * empties although the server has more of it is loaded again.
 */
export const removeFromLists = async (
  novu: Novu,
  { notificationIds, isArchived }: { notificationIds: string[]; isArchived: boolean }
): Promise<void> => {
  const { notifications } = novu;
  const pagesToLoad = notifications.cache.removeByIds(notificationIds, { keepArchived: isArchived });

  await Promise.all(
    pagesToLoad.map(async (args) => {
      const { data } = await notifications.list({ ...args, useCache: false });
      if (data) {
        notifications.cache.update(args, data);
      }
    })
  );
};
