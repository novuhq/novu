export enum AnalyticsEventsEnum {
  INBOX_CONNECTED = 'Inbox Connected - [Inbox]',
  FETCH_NOTIFICATIONS = 'Fetch Notifications - [Inbox]',
  UPDATE_NOTIFICATION_ACTION = 'Update Notification Action - [Inbox]',
  UPDATE_ALL_NOTIFICATIONS = 'Update All Notifications - [Inbox]',
  UPDATE_PREFERENCES = 'Update Preferences - [Inbox]',
  UPDATE_PREFERENCES_BULK = 'Update Preferences Bulk - [Inbox]',
  SNOOZE_NOTIFICATION = 'Snooze Notification - [Inbox]',
  MARK_NOTIFICATIONS_AS_SEEN = 'Mark Notifications As Seen - [Inbox]',
  DELETE_ALL_NOTIFICATIONS = 'Delete All Notifications - [Inbox]',
}

/** A notification filter as tracked: whether it filters by `data`, without the subscriber's data it filters by. */
export function toTrackedFilter<T extends { data?: unknown }>(filter: T | undefined) {
  if (!filter) {
    return filter;
  }

  const { data, ...rest } = filter;

  return { ...rest, hasDataFilter: Boolean(data) };
}
