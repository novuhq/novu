import { AUDIT_ACTION_FILTER_VALUES } from '@novu/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { getPersistedPageSize, usePersistedPageSize } from '@/hooks/use-persisted-page-size';
import {
  type AuditLogTimeRange,
  CUSTOM_AUDIT_LOG_DATE_RANGE,
  DEFAULT_AUDIT_LOG_DATE_RANGE,
  LONGEST_AUDIT_LOG_DATE_RANGE,
  readTimeRange,
} from '@/utils/audit-log-time-range';

export const AUDIT_LOG_PAGE_SIZES = [20, 50, 100];
const DEFAULT_PAGE_SIZE = 50;
/** The page size chosen last is kept in the browser under this name, as every table keeps its own. */
const AUDIT_LOGS_TABLE_ID = 'audit-logs-table';

/** The Scope filter's choice for organization-wide events, which happened in no environment and touched none. */
export const ORGANIZATION_ENVIRONMENT = 'organization';

export type AuditLogFilters = AuditLogTimeRange & {
  /** Environment ids, and `organization` for organization-wide events. Empty for every environment. */
  environments: string[];
  /** An actor filter value: `id:<actor id>` or `type:<actor type>`. */
  actor: string;
  actions: string[];
  sources: string[];
  resourceId: string;
  ip: string;
};

const FILTER_PARAMS: Record<keyof AuditLogFilters, string> = {
  dateRange: 'range',
  from: 'from',
  to: 'to',
  environments: 'environment',
  actor: 'actor',
  actions: 'events',
  sources: 'sources',
  resourceId: 'resourceId',
  ip: 'ip',
};

function readList(value: string | null): string[] {
  return value ? value.split(',').filter(Boolean) : [];
}

/**
 * What the Event filter knows: event names, and kinds such as `integration.*`. A link can hold others, such as an
 * event renamed since it was shared.
 */
const KNOWN_EVENTS: ReadonlySet<string> = new Set(AUDIT_ACTION_FILTER_VALUES);

function isKnownEvent(value: string): boolean {
  return KNOWN_EVENTS.has(value);
}

/**
 * A link's filters the page can't use, fixed in place. Event names the log doesn't know are dropped, so the other
 * filters still apply. A time range that can't be read, such as one that starts after it ends, gives way to the
 * default range the page falls back to, so the URL says what the list shows. `undefined` when nothing needs fixing.
 */
export function repairAuditLogLink(
  params: URLSearchParams
): { params: URLSearchParams; removedEvents: string[] } | undefined {
  const next = new URLSearchParams(params);
  const events = readList(params.get(FILTER_PARAMS.actions));
  const removedEvents = events.filter((event) => !isKnownEvent(event));

  if (removedEvents.length > 0) {
    const kept = events.filter(isKnownEvent);

    if (kept.length > 0) {
      next.set(FILTER_PARAMS.actions, kept.join(','));
    } else {
      next.delete(FILTER_PARAMS.actions);
    }
  }

  const linkedRange = params.get(FILTER_PARAMS.dateRange);
  const range = readTimeRange(linkedRange, params.get(FILTER_PARAMS.from), params.get(FILTER_PARAMS.to));

  if (linkedRange !== null && linkedRange !== range.dateRange) {
    if (range.dateRange === DEFAULT_AUDIT_LOG_DATE_RANGE) {
      next.delete(FILTER_PARAMS.dateRange);
    } else {
      next.set(FILTER_PARAMS.dateRange, range.dateRange);
    }
  }

  if (range.dateRange !== CUSTOM_AUDIT_LOG_DATE_RANGE) {
    next.delete(FILTER_PARAMS.from);
    next.delete(FILTER_PARAMS.to);
  }

  return next.toString() === params.toString() ? undefined : { params: next, removedEvents };
}

/**
 * What the API is asked for by the Scope filter: the environments' ids, and organization-wide events when
 * Organization is chosen.
 */
export function environmentQueryOf(environments: string[]): { environmentIds?: string[]; organizationWide?: true } {
  const environmentIds = environments.filter((value) => value !== ORGANIZATION_ENVIRONMENT);

  return {
    ...(environmentIds.length > 0 ? { environmentIds } : {}),
    ...(environments.includes(ORGANIZATION_ENVIRONMENT) ? { organizationWide: true } : {}),
  };
}

/**
 * Sets a link to the whole history of one resource: only that resource, over the longest range, so no filter left
 * from before hides part of it. The page size and the open event stay.
 */
export function showResourceHistoryIn(params: URLSearchParams, resourceId: string): void {
  for (const param of Object.values(FILTER_PARAMS)) {
    params.delete(param);
  }

  params.delete('cursor');
  params.set(FILTER_PARAMS.resourceId, resourceId);
  params.set(FILTER_PARAMS.dateRange, LONGEST_AUDIT_LOG_DATE_RANGE);
}

/** The link without the open event: what the list shows behind the drawer. */
function listSearchOf(params: URLSearchParams): string {
  const list = new URLSearchParams(params);
  list.delete('eventId');

  return list.toString();
}

/** Marks the history entry the drawer added on opening, with the link it was opened from. */
type DrawerEntryState = { auditDrawerOpenedFrom?: string };

/**
 * Whether closing the drawer goes back in history: only from the entry the drawer added on opening, and while the
 * list behind it is still the one it was opened from, so closing and Back agree and no entries pile up. After the
 * filters or the page changed, closing stays on the new list instead.
 */
export function closesDrawerByGoingBack(state: unknown, params: URLSearchParams): boolean {
  const openedFrom = (state as DrawerEntryState | null | undefined)?.auditDrawerOpenedFrom;

  return openedFrom !== undefined && openedFrom === listSearchOf(params);
}

/** Whether filters other than the time range are on, which narrow what the range holds. */
export function isNarrowedBy(filters: AuditLogFilters): boolean {
  return (
    Boolean(filters.actor || filters.resourceId || filters.ip) ||
    filters.environments.length > 0 ||
    filters.actions.length > 0 ||
    filters.sources.length > 0
  );
}

/**
 * Puts a page of the log in the link with its size, so Back and a shared link show the page as it was, whatever size is
 * chosen later. Without a cursor it is the newest page, which takes the size chosen last.
 */
function setPageIn(params: URLSearchParams, cursor: string | null, limit: number) {
  if (cursor) {
    params.set('cursor', cursor);
    params.set('limit', String(limit));
  } else {
    params.delete('cursor');
  }
}

/** The Audit logs tab keeps its filters, page and open event in the URL, so a link shows the same rows. */
export function useAuditLogsUrlState() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();

  const filters = useMemo<AuditLogFilters>(() => {
    return {
      ...readTimeRange(
        searchParams.get(FILTER_PARAMS.dateRange),
        searchParams.get(FILTER_PARAMS.from),
        searchParams.get(FILTER_PARAMS.to)
      ),
      environments: readList(searchParams.get(FILTER_PARAMS.environments)),
      actor: searchParams.get(FILTER_PARAMS.actor) ?? '',
      // A link's unknown event names are never asked for; the link is fixed below.
      actions: readList(searchParams.get(FILTER_PARAMS.actions)).filter(isKnownEvent),
      sources: readList(searchParams.get(FILTER_PARAMS.sources)),
      resourceId: searchParams.get(FILTER_PARAMS.resourceId) ?? '',
      ip: searchParams.get(FILTER_PARAMS.ip) ?? '',
    };
  }, [searchParams]);

  const cursor = searchParams.get('cursor') ?? undefined;
  const selectedEventId = searchParams.get('eventId');
  const { setPageSize: rememberPageSize } = usePersistedPageSize({
    tableId: AUDIT_LOGS_TABLE_ID,
    defaultPageSize: DEFAULT_PAGE_SIZE,
  });
  // The link's page size, or without one the size chosen last in this browser, if the footer offers it.
  const limit = useMemo(() => {
    const sizes = [Number(searchParams.get('limit')), getPersistedPageSize(AUDIT_LOGS_TABLE_ID, DEFAULT_PAGE_SIZE)];

    return sizes.find((size) => AUDIT_LOG_PAGE_SIZES.includes(size)) ?? DEFAULT_PAGE_SIZE;
  }, [searchParams]);
  // The event names fixing a link dropped, for the note that says so.
  const [removedFromLink, setRemovedFromLink] = useState<string[]>([]);

  // Checked on each navigation, not only when the search differs from the last render: the environment provider writes
  // the URL from its own render when the environments load, which can bring the old link back in the same batch as
  // this fix, so the search this hook last read looks unchanged.
  useEffect(() => {
    const repair = repairAuditLogLink(new URLSearchParams(location.search));

    if (!repair) {
      return;
    }

    setSearchParams(repair.params, { replace: true });

    if (repair.removedEvents.length > 0) {
      setRemovedFromLink(repair.removedEvents);
    }
  }, [location, setSearchParams]);

  const navigate = useNavigate();

  /**
   * Changes the link in place, keeping the history entry's state, such as the drawer's mark. Opening the drawer and
   * turning the page add an entry instead, so Back closes the drawer or returns to the page before.
   */
  const update = useCallback(
    (change: (params: URLSearchParams) => void, entry: { push?: boolean; state?: unknown } = {}) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          change(next);

          return next;
        },
        { replace: !entry.push, state: 'state' in entry ? entry.state : location.state }
      );
    },
    [setSearchParams, location.state]
  );

  /** Any filter change starts again from the newest events. */
  const setFilters = useCallback(
    (patch: Partial<AuditLogFilters>) =>
      update((params) => {
        for (const [key, value] of Object.entries(patch) as Array<[keyof AuditLogFilters, string | string[]]>) {
          const text = Array.isArray(value) ? value.join(',') : value;
          const isDefault = key === 'dateRange' && text === DEFAULT_AUDIT_LOG_DATE_RANGE;

          if (text && !isDefault) {
            params.set(FILTER_PARAMS[key], text);
          } else {
            params.delete(FILTER_PARAMS[key]);
          }
        }

        params.delete('cursor');
      }),
    [update]
  );

  const clearFilters = useCallback(
    () =>
      update((params) => {
        for (const param of Object.values(FILTER_PARAMS)) {
          params.delete(param);
        }

        params.delete('cursor');
      }),
    [update]
  );

  /** "View history": the resource's whole history, in place of the filters, unlike "Filter by…", which narrows. */
  const showResourceHistory = useCallback(
    (resourceId: string) => update((params) => showResourceHistoryIn(params, resourceId)),
    [update]
  );

  /** Turns the page, as the footer's Previous and Next do. */
  const setCursor = useCallback(
    (next: string | null) => update((params) => setPageIn(params, next, limit), { push: true, state: null }),
    [update, limit]
  );

  /** Starts again from the newest events with this many on a page, and remembers the size for the next visit. */
  const setLimit = useCallback(
    (next: number) => {
      rememberPageSize(next);
      update((params) => {
        params.set('limit', String(next));
        params.delete('cursor');
      });
    },
    [update, rememberPageSize]
  );

  /** Opens an event on another page of the log, which the list moves to with it, as the drawer's steps do. */
  const openEventOnPage = useCallback(
    (pageCursor: string | null, eventId: string) =>
      update((params) => {
        setPageIn(params, pageCursor, limit);
        params.set('eventId', eventId);
      }),
    [update, limit]
  );

  /**
   * Opens an event in the drawer, or closes it. Opening adds a history entry, so Back closes the drawer; moving to
   * another event replaces it. Closing goes back to the entry the drawer was opened from when the list is unchanged.
   */
  const selectEvent = useCallback(
    (eventId: string | null) => {
      if (!eventId) {
        if (closesDrawerByGoingBack(location.state, searchParams)) {
          void navigate(-1);

          return;
        }

        update((params) => params.delete('eventId'), { state: null });

        return;
      }

      const isOpening = !searchParams.get('eventId');
      const entry: { push?: boolean; state?: DrawerEntryState } = isOpening
        ? { push: true, state: { auditDrawerOpenedFrom: listSearchOf(searchParams) } }
        : {};

      update((params) => params.set('eventId', eventId), entry);
    },
    [update, navigate, location.state, searchParams]
  );

  const hasActiveFilters = filters.dateRange !== DEFAULT_AUDIT_LOG_DATE_RANGE || isNarrowedBy(filters);

  return {
    filters,
    setFilters,
    clearFilters,
    showResourceHistory,
    hasActiveFilters,
    cursor,
    setCursor,
    limit,
    setLimit,
    selectedEventId,
    selectEvent,
    openEventOnPage,
    removedFromLink,
  };
}
