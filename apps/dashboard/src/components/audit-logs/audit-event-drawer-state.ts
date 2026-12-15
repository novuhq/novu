import { responseStatusOf } from './audit-logs-errors';

export type DrawerState = 'event' | 'loading' | 'missing' | 'error';

/**
 * What the drawer shows: the event, a skeleton while it loads, that it is gone from the log (a 404, or nothing to show),
 * or a failure worth trying again, such as a server or network error.
 */
export function drawerStateOf({
  hasEvent,
  isLoading,
  error,
}: {
  hasEvent: boolean;
  isLoading: boolean;
  error: Error | null;
}): DrawerState {
  if (hasEvent) {
    return 'event';
  }

  if (isLoading) {
    return 'loading';
  }

  return !error || responseStatusOf(error) === 404 ? 'missing' : 'error';
}
