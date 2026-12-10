import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type AuditLogTimeRange, DEFAULT_AUDIT_LOG_DATE_RANGE, readTimeRange } from '@/utils/audit-log-time-range';

export const AUDIT_LOG_PAGE_SIZES = [20, 50, 100];
const DEFAULT_PAGE_SIZE = 50;

export type AuditLogFilters = AuditLogTimeRange & {
  /** Empty for every environment. */
  environmentId: string;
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
  environmentId: 'environment',
  actor: 'actor',
  actions: 'events',
  sources: 'sources',
  resourceId: 'resourceId',
  ip: 'ip',
};

function readList(value: string | null): string[] {
  return value ? value.split(',').filter(Boolean) : [];
}

/** Whether filters other than the time range are on, which narrow what the range holds. */
export function isNarrowedBy(filters: AuditLogFilters): boolean {
  return (
    Boolean(filters.environmentId || filters.actor || filters.resourceId || filters.ip) ||
    filters.actions.length > 0 ||
    filters.sources.length > 0
  );
}

/** The Audit logs tab keeps its filters, page and open event in the URL, so a link shows the same rows. */
export function useAuditLogsUrlState() {
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo<AuditLogFilters>(() => {
    return {
      ...readTimeRange(
        searchParams.get(FILTER_PARAMS.dateRange),
        searchParams.get(FILTER_PARAMS.from),
        searchParams.get(FILTER_PARAMS.to)
      ),
      environmentId: searchParams.get(FILTER_PARAMS.environmentId) ?? '',
      actor: searchParams.get(FILTER_PARAMS.actor) ?? '',
      actions: readList(searchParams.get(FILTER_PARAMS.actions)),
      sources: readList(searchParams.get(FILTER_PARAMS.sources)),
      resourceId: searchParams.get(FILTER_PARAMS.resourceId) ?? '',
      ip: searchParams.get(FILTER_PARAMS.ip) ?? '',
    };
  }, [searchParams]);

  const cursor = searchParams.get('cursor') ?? undefined;
  const selectedEventId = searchParams.get('eventId');
  const limitParam = Number(searchParams.get('limit'));
  const limit = AUDIT_LOG_PAGE_SIZES.includes(limitParam) ? limitParam : DEFAULT_PAGE_SIZE;

  const update = useCallback(
    (change: (params: URLSearchParams) => void) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          change(next);

          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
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

  const setCursor = useCallback(
    (next: string | null) =>
      update((params) => {
        if (next) {
          params.set('cursor', next);
        } else {
          params.delete('cursor');
        }
      }),
    [update]
  );

  const setLimit = useCallback(
    (next: number) =>
      update((params) => {
        params.set('limit', String(next));
        params.delete('cursor');
      }),
    [update]
  );

  const selectEvent = useCallback(
    (eventId: string | null) =>
      update((params) => {
        if (eventId) {
          params.set('eventId', eventId);
        } else {
          params.delete('eventId');
        }
      }),
    [update]
  );

  const hasActiveFilters = filters.dateRange !== DEFAULT_AUDIT_LOG_DATE_RANGE || isNarrowedBy(filters);

  return {
    filters,
    setFilters,
    clearFilters,
    hasActiveFilters,
    cursor,
    setCursor,
    limit,
    setLimit,
    selectedEventId,
    selectEvent,
  };
}
