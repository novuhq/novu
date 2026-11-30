import type { Novu } from '../../novu';
import type { NotificationFilter } from '../../types';

/** Keeps the cached lists of `filter` (of every filter without one) on screen and synced until a list call reloads them. */
export const invalidateNotifications = (novu: Novu, filter?: NotificationFilter): void =>
  novu.notifications.cache.invalidate(filter);
