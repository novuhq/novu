import type { IAuditEvent, IAuditEventsPage } from '@novu/shared';
import { AnimatePresence, motion } from 'motion/react';
import { useMemo } from 'react';
import { RiWebhookLine } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import type { AuditEventsQuery } from '@/api/audit-logs';
import { Button } from '@/components/primitives/button';
import { Skeleton } from '@/components/primitives/skeleton';
import { IS_CLOUD } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { useAuditLogsGate } from '@/hooks/use-audit-logs-gate';
import {
  AUDIT_LOG_DATE_RANGES,
  AUDIT_LOG_PAGE_SIZES,
  dateRangeStart,
  LONGEST_AUDIT_LOG_DATE_RANGE,
  useAuditLogsUrlState,
} from '@/hooks/use-audit-logs-url-state';
import { useCanReadAuditLogs } from '@/hooks/use-can-read-audit-logs';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useFetchAuditEvent, useFetchAuditEvents } from '@/hooks/use-fetch-audit-events';
import { buildRoute, ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { AuditEventDrawer } from './audit-event-drawer';
import { parseAuditActorFilterValue } from './audit-log-format';
import { AuditLogsFilters } from './audit-logs-filters';
import { isCompleteIp, listEndLabelOf, listStateOf, pageCursorsOf } from './audit-logs-list-state';
import { AuditLogsPagination } from './audit-logs-pagination';
import {
  AuditLogsEmptyState,
  AuditLogsErrorState,
  AuditLogsListEnd,
  AuditLogsNoAccessState,
  AuditLogsNoMatchState,
} from './audit-logs-states';
import { AuditLogsTable } from './audit-logs-table';
import { AuditLogsUpgrade } from './audit-logs-upgrade';

const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.15, ease: 'easeOut' },
} as const;

type AuditLogsContentProps = { contentHeight?: string };

/**
 * The Audit logs tab of the Activity page: the organization's audit log from every environment. Community installs
 * and Cloud plans below Enterprise see what it offers; only owners and admins can read it.
 */
export function AuditLogsContent({ contentHeight = 'h-[calc(100vh-170px)]' }: AuditLogsContentProps) {
  const { currentOrganization } = useAuth();
  const gate = useAuditLogsGate();

  if (gate.state === 'community') {
    return <AuditLogsUpgrade edition="community" />;
  }

  if (gate.state === 'loading') {
    return (
      <div className="flex flex-col gap-2 p-2.5">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-[480px] w-full" />
      </div>
    );
  }

  if (gate.state === 'upgrade') {
    return <AuditLogsUpgrade edition="cloud" apiServiceLevel={gate.apiServiceLevel} />;
  }

  if (gate.state === 'no-access') {
    return (
      <div className={cn('flex flex-col p-2.5', contentHeight)}>
        <AuditLogsNoAccessState organizationName={currentOrganization?.name} />
      </div>
    );
  }

  return <AuditLogList contentHeight={contentHeight} />;
}

/** What the API is asked for: the URL's filters, with the typed ones settled and the time range fixed. */
function useAuditLogQuery(urlState: ReturnType<typeof useAuditLogsUrlState>) {
  const { filters, limit, cursor } = urlState;
  const resourceId = useDebouncedValue(filters.resourceId, 400);
  const ip = useDebouncedValue(filters.ip, 400);
  // The time range starts from when it was picked, so the rows don't move while someone reads them.
  const occurredGte = useMemo(() => dateRangeStart(filters.dateRange).toISOString(), [filters.dateRange]);

  const query = useMemo<AuditEventsQuery>(
    () => ({
      limit,
      cursor,
      occurredGte,
      environmentIds: filters.environmentId ? [filters.environmentId] : undefined,
      actions: filters.actions.length ? filters.actions : undefined,
      sources: filters.sources.length ? filters.sources : undefined,
      resourceId: resourceId || undefined,
      ip: ip || undefined,
      ...parseAuditActorFilterValue(filters.actor),
    }),
    [limit, cursor, occurredGte, filters, resourceId, ip]
  );

  return {
    query,
    occurredGte,
    isIpIncomplete: Boolean(ip) && !isCompleteIp(ip),
    // The URL holds what is typed at once; the query takes it once typing stops.
    isSettling: resourceId !== filters.resourceId || ip !== filters.ip,
  };
}

/** The event open in the drawer: from the page when it is on it, or fetched when a link opened it. */
function useSelectedAuditEvent(events: IAuditEvent[], selectedEventId: string | null, isPagePending: boolean) {
  const selectedIndex = events.findIndex((event) => event.id === selectedEventId);
  const selectedFromPage = selectedIndex >= 0 ? events[selectedIndex] : undefined;
  const {
    data: selectedFromLink,
    isLoading,
    error,
    refetch,
  } = useFetchAuditEvent(selectedEventId, {
    enabled: Boolean(selectedEventId) && !selectedFromPage && !isPagePending,
  });

  return {
    selectedIndex,
    selectedEvent: selectedFromPage ?? selectedFromLink,
    isLoading: isLoading || (isPagePending && !selectedFromPage),
    error: selectedFromPage ? null : error,
    retry: () => refetch(),
  };
}

function AuditLogList({ contentHeight }: { contentHeight: string }) {
  const { currentOrganization } = useAuth();
  const { environments = [] } = useEnvironment();
  const urlState = useAuditLogsUrlState();
  const {
    filters,
    setFilters,
    clearFilters,
    hasActiveFilters,
    hasNarrowingFilters,
    cursor,
    selectedEventId,
    selectEvent,
  } = urlState;
  const { query, occurredGte, isIpIncomplete, isSettling } = useAuditLogQuery(urlState);
  const {
    data: page,
    isPending,
    error,
    isPlaceholderData,
    refetch,
  } = useFetchAuditEvents(query, {
    enabled: !isIpIncomplete,
  });
  const events = isIpIncomplete ? [] : (page?.data ?? []);
  const isLoading = isPending && !isIpIncomplete;
  const selected = useSelectedAuditEvent(events, selectedEventId, isPending);
  const state = listStateOf({
    error,
    isEmpty: !isLoading && events.length === 0,
    isNarrowed: hasNarrowingFilters || Boolean(cursor),
  });
  const rangeLabel =
    AUDIT_LOG_DATE_RANGES.find((option) => option.value === filters.dateRange)?.label ?? AUDIT_LOG_DATE_RANGES[2].label;

  // Access ended while the tab was open, such as the plan or the role changing: shown as the tab shows it on a reload.
  if (state === 'upgrade') {
    return <AuditLogsUpgrade edition="cloud" />;
  }

  if (state === 'no-access') {
    return (
      <div className={cn('flex flex-col p-2.5', contentHeight)}>
        <AuditLogsNoAccessState organizationName={currentOrganization?.name} />
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col gap-2 px-2.5 pb-2.5 pt-1.5', contentHeight)}>
      <div className="flex items-center justify-between gap-2">
        <AuditLogsFilters
          filters={filters}
          onFiltersChange={setFilters}
          onReset={clearFilters}
          showReset={hasActiveFilters}
          environments={environments}
          occurredGte={occurredGte}
        />
        <AuditWebhooksButton />
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={state} {...fade} className="flex min-h-0 flex-1 flex-col">
          {state === 'error' && <AuditLogsErrorState onRetry={() => refetch()} />}
          {state === 'empty' && (
            <AuditLogsEmptyState
              rangeLabel={rangeLabel}
              onShowLongest={
                filters.dateRange === LONGEST_AUDIT_LOG_DATE_RANGE
                  ? undefined
                  : () => setFilters({ dateRange: LONGEST_AUDIT_LOG_DATE_RANGE })
              }
            />
          )}
          {state === 'no-match' && <AuditLogsNoMatchState tag={filters.actions[0]} onClear={clearFilters} />}
          {state === 'list' && (
            <div className="flex min-h-0 flex-col gap-2">
              <div
                className={cn(
                  'min-h-0 overflow-auto transition-opacity duration-200 ease-out',
                  isPlaceholderData && 'opacity-60'
                )}
              >
                <AuditLogsTable
                  events={events}
                  environments={environments}
                  isLoading={isLoading}
                  selectedEventId={selectedEventId}
                  onSelect={(event) => selectEvent(event.id)}
                  onFilter={setFilters}
                />
                {!isLoading && events.length > 0 && !page?.next && (
                  <AuditLogsListEnd
                    label={listEndLabelOf({
                      rangeLabel,
                      isLongestRange: filters.dateRange === LONGEST_AUDIT_LOG_DATE_RANGE,
                      isNarrowed: hasNarrowingFilters,
                    })}
                  />
                )}
              </div>
              <AuditLogsFooter urlState={urlState} cursors={pageCursorsOf(page, isPlaceholderData || isSettling)} />
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <AuditEventDrawer
        isOpen={Boolean(selectedEventId)}
        event={selected.selectedEvent}
        isLoading={selected.isLoading}
        error={selected.error}
        onRetry={selected.retry}
        environments={environments}
        onClose={() => selectEvent(null)}
        onPrevious={selected.selectedIndex > 0 ? () => selectEvent(events[selected.selectedIndex - 1].id) : undefined}
        onNext={
          selected.selectedIndex >= 0 && selected.selectedIndex < events.length - 1
            ? () => selectEvent(events[selected.selectedIndex + 1].id)
            : undefined
        }
      />
    </div>
  );
}

function AuditLogsFooter({
  urlState,
  cursors,
}: {
  urlState: ReturnType<typeof useAuditLogsUrlState>;
  cursors: Pick<IAuditEventsPage, 'previous' | 'next'>;
}) {
  return (
    <AuditLogsPagination
      pageSize={urlState.limit}
      pageSizeOptions={AUDIT_LOG_PAGE_SIZES}
      hasPreviousPage={Boolean(cursors.previous)}
      hasNextPage={Boolean(cursors.next)}
      onPreviousPage={() => urlState.setCursor(cursors.previous)}
      onNextPage={() => urlState.setCursor(cursors.next)}
      onPageSizeChange={urlState.setLimit}
    />
  );
}

/** Opens the organization's audit webhooks; Cloud only, for owners and admins. */
function AuditWebhooksButton() {
  const navigate = useNavigate();
  const { canRead } = useCanReadAuditLogs();
  const { currentEnvironment } = useEnvironment();
  const environmentSlug = currentEnvironment?.slug;

  if (!IS_CLOUD || !canRead || !environmentSlug) {
    return null;
  }

  return (
    <Button
      variant="secondary"
      mode="outline"
      size="xs"
      leadingIcon={RiWebhookLine}
      onClick={() => navigate(buildRoute(ROUTES.ACTIVITY_AUDIT_LOGS_WEBHOOKS, { environmentSlug }))}
    >
      Webhooks
    </Button>
  );
}
