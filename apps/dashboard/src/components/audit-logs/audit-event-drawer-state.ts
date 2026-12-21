import type { IAuditEvent, IAuditEventSummary } from '@novu/shared';
import { useState } from 'react';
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

/** What the drawer shows of its event: the row it was opened on, the whole event, and how reading the event went. */
export type DrawerContent = {
  summary?: IAuditEventSummary;
  event?: IAuditEvent;
  isLoading: boolean;
  error: Error | null;
};

/**
 * The drawer's content while it is open and, while it slides out, the content it showed last. The page lets go of the
 * event as soon as the drawer closes, so without this the drawer would show "Event not found" on its way out.
 */
export function useContentWhileClosing(content: DrawerContent, isOpen: boolean): DrawerContent {
  const [kept, setKept] = useState(content);
  const isNew =
    kept.summary !== content.summary ||
    kept.event !== content.event ||
    kept.isLoading !== content.isLoading ||
    kept.error !== content.error;

  // Kept during the render, the way React lets a component keep a value from an earlier one: no frame shows older content.
  if (isOpen && isNew) {
    setKept(content);
  }

  return isOpen ? content : kept;
}

/** Where the drawer's Newer or Older goes from the open event. */
export type DrawerStep =
  | { kind: 'row'; eventId: string }
  /** The page next to this one, opened at its first row (going older) or its last (going newer). */
  | { kind: 'page'; cursor: string; edge: 'first' | 'last' };

/**
 * The next row on the page, or past the page's end the page next to it, as the footer's cursors reach it. Nowhere at the
 * true start or end of the filtered log, or for an event that isn't on the page, such as one opened by a link.
 */
export function drawerStepOf({
  events,
  selectedIndex,
  cursors,
  direction,
}: {
  events: Array<{ id: string }>;
  selectedIndex: number;
  cursors: { previous: string | null; next: string | null };
  direction: 'newer' | 'older';
}): DrawerStep | undefined {
  if (selectedIndex < 0 || selectedIndex >= events.length) {
    return undefined;
  }

  if (direction === 'older') {
    if (selectedIndex < events.length - 1) {
      return { kind: 'row', eventId: events[selectedIndex + 1].id };
    }

    return cursors.next ? { kind: 'page', cursor: cursors.next, edge: 'first' } : undefined;
  }

  if (selectedIndex > 0) {
    return { kind: 'row', eventId: events[selectedIndex - 1].id };
  }

  return cursors.previous ? { kind: 'page', cursor: cursors.previous, edge: 'last' } : undefined;
}
