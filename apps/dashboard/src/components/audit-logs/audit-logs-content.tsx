import type { IAuditEventSummary, IAuditEventsPage } from '@novu/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RiWebhookLine } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import type { AuditEventsQuery } from '@/api/audit-logs';
import { Button } from '@/components/primitives/button';
import { Skeleton } from '@/components/primitives/skeleton';
import { ToastIcon } from '@/components/primitives/sonner';
import { showToast } from '@/components/primitives/sonner-helpers';
import { TablePaginationFooter } from '@/components/primitives/table-pagination-footer';
import { IS_CLOUD } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { useAuditLogsGate, useAuditLogsPlanRefusal } from '@/hooks/use-audit-logs-gate';
import {
  AUDIT_LOG_PAGE_SIZES,
  type AuditLogFilters,
  environmentQueryOf,
  isNarrowedBy,
  useAuditLogsUrlState,
} from '@/hooks/use-audit-logs-url-state';
import { useCanReadAuditLogs } from '@/hooks/use-can-read-audit-logs';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useDelayedLoading } from '@/hooks/use-delayed-loading';
import {
  useFetchAuditEvent,
  useFetchAuditEvents,
  usePrefetchAuditEvents,
  useReadAuditEventsPage,
} from '@/hooks/use-fetch-audit-events';
import { LONGEST_AUDIT_LOG_DATE_RANGE, occurredRangeOf, timeRangePhraseOf } from '@/utils/audit-log-time-range';
import { buildRoute, ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { AuditEventDrawer } from './audit-event-drawer';
import { drawerStepOf, openStepPage } from './audit-event-drawer-state';
import { answersEventId } from './audit-event-saves-view';
import { parseAuditActorFilterValue } from './audit-log-format';
import { AuditLogsFilters } from './audit-logs-filters';
import {
  isIpSearch,
  type ListState,
  listEndLabelOf,
  listStateOf,
  pageCursorsOf,
  removedFromLinkNoteOf,
} from './audit-logs-list-state';
import { AuditLogsRefresh } from './audit-logs-refresh';
import {
  AuditLogsEmptyState,
  AuditLogsErrorState,
  AuditLogsInvalidFilterState,
  AuditLogsInvalidIpState,
  AuditLogsListEnd,
  AuditLogsNoAccessState,
  AuditLogsNoMatchState,
} from './audit-logs-states';
import { AuditLogsTable } from './audit-logs-table';
import { AuditLogsUpgrade } from './audit-logs-upgrade';

/**
 * A view fades in as it replaces the last one. It is a CSS animation: Motion's opacity fades leave a frame at their end
 * where the view shows at full opacity, or none, which made the list blink as it switched to "No events".
 */
const VIEW_FADE_IN = 'animate-in fade-in-0 duration-150 ease-out motion-reduce:animate-none';

type AuditLogsContentProps = { contentHeight?: string };

/**
 * The Audit logs tab of the Activity page: the organization's audit log from every environment. Community installs
 * and Cloud plans below Enterprise see what it offers; only owners and admins can read it.
 */
export function AuditLogsContent({ contentHeight = 'h-[calc(100dvh-112px)]' }: AuditLogsContentProps) {
  const { currentOrganization } = useAuth();
  const planRefusal = useAuditLogsPlanRefusal();
  const gate = useAuditLogsGate({ isRefusedByPlan: planRefusal.isRefused });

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

  return <AuditLogList contentHeight={contentHeight} onRefusedByPlan={planRefusal.refuse} />;
}

/** What the API is asked for: the URL's filters, with the typed ones settled and the time range fixed. */
function useAuditLogQuery(urlState: ReturnType<typeof useAuditLogsUrlState>) {
  const { filters, limit, cursor } = urlState;
  const { dateRange, from, to } = filters;
  const resourceId = useDebouncedValue(filters.resourceId, 400);
  const ip = useDebouncedValue(filters.ip, 400);
  // A preset range starts from when it was picked, so the rows don't move while someone reads them.
  const occurredRange = useMemo(() => occurredRangeOf({ dateRange, from, to }), [dateRange, from, to]);

  const query = useMemo<AuditEventsQuery>(
    () => ({
      limit,
      cursor,
      ...occurredRange,
      ...environmentQueryOf(filters.environments),
      actions: filters.actions.length ? filters.actions : undefined,
      sources: filters.sources.length ? filters.sources : undefined,
      resourceId: resourceId || undefined,
      // IPv6 addresses are kept in lowercase.
      ip: ip.toLowerCase() || undefined,
      ...parseAuditActorFilterValue(filters.actor),
    }),
    [limit, cursor, occurredRange, filters, resourceId, ip]
  );

  return {
    query,
    occurredRange,
    isIpUnsearchable: Boolean(ip) && !isIpSearch(ip),
    // The URL holds what is typed at once; the query takes it once typing stops.
    isSettling: resourceId !== filters.resourceId || ip !== filters.ip,
  };
}

/**
 * The filters the shown page was read with. While the next page loads, the last one stays on screen, so its state and
 * wording stay with it rather than flashing those of the new filters, such as "No events in the last 30 days" over a
 * custom range's empty page.
 */
function useShownFilters(filters: AuditLogFilters, isShowingLastPage: boolean): AuditLogFilters {
  const [shown, setShown] = useState(filters);

  if (!isShowingLastPage && shown !== filters) {
    setShown(filters);
  }

  return isShowingLastPage ? shown : filters;
}

/** One note at a time: a link fixed twice, as React's strict mode runs effects twice, updates the note it showed. */
const REMOVED_FROM_LINK_TOAST_ID = 'audit-logs-removed-from-link';

/** Says which of a link's event names were dropped, since the log doesn't know them, such as a renamed event. */
function useRemovedFromLinkNote(removedEvents: string[]) {
  useEffect(() => {
    if (removedEvents.length === 0) {
      return;
    }

    showToast({
      children: () => (
        <>
          <ToastIcon variant="info" />
          <span className="text-sm">{removedFromLinkNoteOf(removedEvents)}</span>
        </>
      ),
      options: { id: REMOVED_FROM_LINK_TOAST_ID },
    });
  }, [removedEvents]);
}

/**
 * The drawer's Newer and Older: the next row, or past the page's end the next page, which the list turns to as its
 * edge row opens, so the list behind the drawer shows where it is. They go nowhere at the true start or end of the
 * filtered log, and wait while a page is read.
 */
function useDrawerSteps({
  events,
  selectedIndex,
  cursors,
  query,
  urlState,
}: {
  events: IAuditEventSummary[];
  selectedIndex: number;
  cursors: Pick<IAuditEventsPage, 'previous' | 'next'>;
  query: AuditEventsQuery;
  urlState: ReturnType<typeof useAuditLogsUrlState>;
}): { newer?: () => void; older?: () => void } {
  const readPage = useReadAuditEventsPage();
  const [isTurningPage, setIsTurningPage] = useState(false);
  // What the list and the drawer show now. A page read for a step opens its row only if none of it changed meanwhile:
  // a filter, the page, the page size or the open event, which the drawer closing clears.
  const shown = useRef('');
  shown.current = JSON.stringify([urlState.filters, urlState.cursor, urlState.limit, urlState.selectedEventId]);

  const stepTo = (direction: 'newer' | 'older') => {
    const step = drawerStepOf({ events, selectedIndex, cursors, direction });

    if (!step || isTurningPage) {
      return undefined;
    }

    if (step.kind === 'row') {
      return () => urlState.selectEvent(step.eventId);
    }

    return async () => {
      const startedFrom = shown.current;
      setIsTurningPage(true);

      try {
        await openStepPage({
          step,
          read: (cursor) => readPage({ ...query, cursor }),
          stillCurrent: () => shown.current === startedFrom,
          open: urlState.openEventOnPage,
        });
      } catch {
        // The arrow stays, to try again.
      } finally {
        setIsTurningPage(false);
      }
    };
  };

  return { newer: stepTo('newer'), older: stepTo('older') };
}

/** Focuses an event's row, when it is on the page; says whether it was. */
function focusEventRow(eventId: string | null): boolean {
  const row = eventId ? document.querySelector<HTMLElement>(`[data-audit-event-row="${CSS.escape(eventId)}"]`) : null;
  row?.focus({ preventScroll: false });

  return Boolean(row);
}

/**
 * The event open in the drawer, read whole, since the page's rows leave out what changed; its row on the page, when it
 * is on it, names it while it loads. The rows above and below it are read ahead, so stepping to them is instant.
 */
function useSelectedAuditEvent(events: IAuditEventSummary[], selectedEventId: string | null) {
  const selectedIndex = events.findIndex((event) => event.id === selectedEventId);
  const { data, isPending, error, refetch } = useFetchAuditEvent(selectedEventId);
  usePrefetchAuditEvents(selectedIndex >= 0 ? [events[selectedIndex - 1]?.id, events[selectedIndex + 1]?.id] : []);

  return {
    selectedIndex,
    summary: selectedIndex >= 0 ? events[selectedIndex] : undefined,
    // The open event, or the merged update that holds the save a link names: no other event's answer stands in.
    selectedEvent: answersEventId(data, selectedEventId) ? data : undefined,
    isLoading: Boolean(selectedEventId) && isPending,
    error,
    retry: () => refetch(),
  };
}

function AuditLogList({ contentHeight, onRefusedByPlan }: { contentHeight: string; onRefusedByPlan: () => void }) {
  const { currentOrganization } = useAuth();
  const { environments = [] } = useEnvironment();
  const urlState = useAuditLogsUrlState();
  const { filters, setFilters, clearFilters, hasActiveFilters, cursor, selectedEventId, selectEvent } = urlState;
  const { query, occurredRange, isIpUnsearchable, isSettling } = useAuditLogQuery(urlState);
  const {
    data: page,
    isPending,
    error,
    isPlaceholderData,
    refetch,
    dataUpdatedAt,
  } = useFetchAuditEvents(query, {
    enabled: !isIpUnsearchable,
  });
  // A quick refresh swaps the rows in place; only a slow one dims them, so changing a filter doesn't make the list blink.
  const isRefreshing = useDelayedLoading(isPlaceholderData, 500) && isPlaceholderData;
  const events = isIpUnsearchable ? [] : (page?.data ?? []);
  const isLoading = isPending && !isIpUnsearchable;
  const selected = useSelectedAuditEvent(events, selectedEventId);
  // What the shown page says about itself follows the filters it was read with, until the next page arrives.
  const shownFilters = useShownFilters(filters, isPlaceholderData && !isIpUnsearchable);
  const isShownNarrowed = isNarrowedBy(shownFilters);
  const state = listStateOf({
    error,
    isEmpty: !isLoading && events.length === 0,
    isNarrowed: isShownNarrowed || Boolean(cursor),
    isIpInvalid: isIpUnsearchable,
  });

  // The event the drawer showed last, whose row takes focus back when it closes.
  const lastOpenEventId = useRef(selectedEventId);

  if (selectedEventId) {
    lastOpenEventId.current = selectedEventId;
  }

  // Previous and Next of the footer, and the drawer's Newer and Older past a page's end, go by the same cursors.
  const cursors = pageCursorsOf(page, isPlaceholderData || isSettling);
  const steps = useDrawerSteps({ events, selectedIndex: selected.selectedIndex, cursors, query, urlState });

  useRemovedFromLinkNote(urlState.removedFromLink);

  // The plan changed while the tab was open. The tab reads it again and, in place of the list, shows what audit logs
  // offer, as a reload would; before the next paint, so the list doesn't blink.
  useLayoutEffect(() => {
    if (state === 'upgrade') {
      onRefusedByPlan();
    }
  }, [state, onRefusedByPlan]);

  const rangePhrase = timeRangePhraseOf(shownFilters);
  const isLongestRange = shownFilters.dateRange === LONGEST_AUDIT_LOG_DATE_RANGE;

  if (state === 'upgrade') {
    return null;
  }

  // Access ended while the tab was open, such as the role changing: shown as the tab shows it on a reload.
  if (state === 'no-access') {
    return (
      <div className={cn('flex flex-col p-2.5', contentHeight)}>
        <AuditLogsNoAccessState organizationName={currentOrganization?.name} />
      </div>
    );
  }

  return (
    <div className={cn('@container flex flex-col gap-2 px-2.5 pb-2.5 pt-1.5', contentHeight)}>
      <div className="flex items-start justify-between gap-2">
        <AuditLogsFilters
          filters={filters}
          onFiltersChange={setFilters}
          onReset={clearFilters}
          showReset={hasActiveFilters}
          environments={environments}
          occurredRange={occurredRange}
        />
        {/* Level with the filters' first line, also when the filters need a second one. */}
        <div className="flex min-h-8 shrink-0 items-center gap-2">
          <AuditLogsRefresh updatedAt={dataUpdatedAt} />
          <AuditWebhooksButton />
        </div>
      </div>

      <div key={state} className={cn('flex min-h-0 flex-1 flex-col', VIEW_FADE_IN)}>
        {state !== 'list' && (
          <AuditLogsStateView
            state={state}
            rangePhrase={rangePhrase}
            tag={shownFilters.actions[0]}
            ip={filters.ip}
            onRetry={() => refetch()}
            onClear={clearFilters}
            onShowLongest={
              isLongestRange
                ? undefined
                : () => setFilters({ dateRange: LONGEST_AUDIT_LOG_DATE_RANGE, from: '', to: '' })
            }
          />
        )}
        {state === 'list' && (
          <AuditLogsTable
            events={events}
            environments={environments}
            isLoading={isLoading}
            isRefreshing={isRefreshing}
            pageSize={urlState.limit}
            selectedEventId={selectedEventId}
            onSelect={(event) => selectEvent(event.id)}
            onFilter={setFilters}
            onViewHistory={urlState.showResourceHistory}
            listEnd={
              events.length > 0 &&
              !page?.next && (
                <AuditLogsListEnd
                  label={listEndLabelOf({
                    rangePhrase,
                    isLongestRange,
                    isNarrowed: isShownNarrowed,
                    oldestShownAt: events.at(-1)?.occurredAt,
                  })}
                />
              )
            }
            footer={page && <AuditLogsFooter page={page} urlState={urlState} cursors={cursors} />}
          />
        )}
      </div>

      <AuditEventDrawer
        isOpen={Boolean(selectedEventId)}
        summary={selected.summary}
        event={selected.selectedEvent}
        isLoading={selected.isLoading}
        error={selected.error}
        onRetry={selected.retry}
        environments={environments}
        onFilter={setFilters}
        onViewHistory={urlState.showResourceHistory}
        onReturnFocus={() => focusEventRow(lastOpenEventId.current)}
        onClose={() => selectEvent(null)}
        onPrevious={steps.newer}
        onNext={steps.older}
      />
    </div>
  );
}

/** What the page shows in place of the rows: why there are none, or why they couldn't be read, and what to do. */
function AuditLogsStateView({
  state,
  rangePhrase,
  tag,
  ip,
  onRetry,
  onClear,
  onShowLongest,
}: {
  state: ListState;
  rangePhrase: string;
  /** The first Event filter, which the no-match illustration shows. */
  tag?: string;
  ip: string;
  onRetry: () => void;
  onClear: () => void;
  /** Widens the range to everything the log keeps; not offered at that range already. */
  onShowLongest?: () => void;
}) {
  switch (state) {
    case 'error':
      return <AuditLogsErrorState onRetry={onRetry} />;
    case 'empty':
      return <AuditLogsEmptyState rangePhrase={rangePhrase} onShowLongest={onShowLongest} />;
    case 'no-match':
      return <AuditLogsNoMatchState tag={tag} onClear={onClear} />;
    case 'invalid-filter':
      return <AuditLogsInvalidFilterState onClear={onClear} />;
    case 'invalid-ip':
      return <AuditLogsInvalidIpState ip={ip} onClear={onClear} />;
    default:
      return null;
  }
}

/** The table's footer: how many events match the filters, the previous and next pages, and the page size. */
function AuditLogsFooter({
  page,
  urlState,
  cursors,
}: {
  page: IAuditEventsPage;
  urlState: ReturnType<typeof useAuditLogsUrlState>;
  cursors: Pick<IAuditEventsPage, 'previous' | 'next'>;
}) {
  return (
    <TablePaginationFooter
      pageSize={urlState.limit}
      pageSizeOptions={AUDIT_LOG_PAGE_SIZES}
      currentPageItemsCount={page.data.length}
      hasPreviousPage={Boolean(cursors.previous)}
      hasNextPage={Boolean(cursors.next)}
      onPreviousPage={() => urlState.setCursor(cursors.previous)}
      onNextPage={() => urlState.setCursor(cursors.next)}
      onPageSizeChange={urlState.setLimit}
      itemName="events"
      totalCount={page.totalCount}
      totalCountCapped={page.totalCountCapped}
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
      aria-label="Webhooks"
      className="@max-xl:px-2"
      onClick={() => navigate(buildRoute(ROUTES.ACTIVITY_AUDIT_LOGS_WEBHOOKS, { environmentSlug }))}
    >
      <span className="@max-xl:hidden">Webhooks</span>
    </Button>
  );
}
