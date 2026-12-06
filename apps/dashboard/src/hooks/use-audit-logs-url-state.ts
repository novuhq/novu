import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export const AUDIT_LOG_DATE_RANGES = [
  { value: '24h', label: 'Last 24 hours', ms: 24 * 60 * 60 * 1000 },
  { value: '7d', label: 'Last 7 days', ms: 7 * 24 * 60 * 60 * 1000 },
  { value: '30d', label: 'Last 30 days', ms: 30 * 24 * 60 * 60 * 1000 },
  { value: '90d', label: 'Last 90 days', ms: 90 * 24 * 60 * 60 * 1000 },
  { value: '12m', label: 'Last 12 months', ms: 365 * 24 * 60 * 60 * 1000 },
] as const;

export const DEFAULT_AUDIT_LOG_DATE_RANGE = '30d';
/** The longest range: everything the log keeps. */
export const LONGEST_AUDIT_LOG_DATE_RANGE = '12m';
export const AUDIT_LOG_PAGE_SIZES = [20, 50, 100];
const DEFAULT_PAGE_SIZE = 50;

export type AuditLogFilters = {
  dateRange: string;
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

export function dateRangeStart(dateRange: string, now = Date.now()): Date {
  const range = AUDIT_LOG_DATE_RANGES.find((option) => option.value === dateRange) ?? AUDIT_LOG_DATE_RANGES[2];

  return new Date(now - range.ms);
}

/** The Audit logs tab keeps its filters, page and open event in the URL, so a link shows the same rows. */
export function useAuditLogsUrlState() {
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo<AuditLogFilters>(() => {
    const dateRange = searchParams.get(FILTER_PARAMS.dateRange);

    return {
      dateRange: AUDIT_LOG_DATE_RANGES.some((option) => option.value === dateRange)
        ? (dateRange as string)
        : DEFAULT_AUDIT_LOG_DATE_RANGE,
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

  // Filters other than the time range, which narrow what the range holds.
  const hasNarrowingFilters =
    Boolean(filters.environmentId || filters.actor || filters.resourceId || filters.ip) ||
    filters.actions.length > 0 ||
    filters.sources.length > 0;
  const hasActiveFilters = filters.dateRange !== DEFAULT_AUDIT_LOG_DATE_RANGE || hasNarrowingFilters;

  return {
    filters,
    setFilters,
    clearFilters,
    hasActiveFilters,
    hasNarrowingFilters,
    cursor,
    setCursor,
    limit,
    setLimit,
    selectedEventId,
    selectEvent,
  };
}
