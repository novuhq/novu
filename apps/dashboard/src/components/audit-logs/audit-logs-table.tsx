import type { IAuditEventSummary, IEnvironment } from '@novu/shared';
import { Skeleton } from '@/components/primitives/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/primitives/table';
import TruncatedText from '@/components/truncated-text';
import type { AuditLogFilters } from '@/hooks/use-audit-logs-url-state';
import { cn } from '@/utils/ui';
import { ActorCell, EnvironmentCell, EventChip, ResourceCell } from './audit-log-cells';
import { touchedEnvironmentsOf } from './audit-log-format';
import {
  AuditActorHoverCard,
  AuditEventHoverCard,
  AuditResourceHoverCard,
  AuditTimeHoverCard,
} from './audit-log-hover-cards';

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const COLUMNS = ['Date', 'Actor', 'Event', 'Resource', 'Scope', 'IP address'];
const CELL = 'h-11 px-3 py-0 border-b border-neutral-100';

type AuditLogsTableProps = {
  events: IAuditEventSummary[];
  environments: IEnvironment[];
  isLoading: boolean;
  /** Dims the rows while the page that replaces them is slow to load. */
  isRefreshing?: boolean;
  /** How many rows stand in for the first page while it loads. */
  pageSize: number;
  selectedEventId: string | null;
  onSelect: (event: IAuditEventSummary) => void;
  /** Narrows the log from a hover card's "Filter by event" or "Filter by actor". */
  onFilter: (patch: Partial<AuditLogFilters>) => void;
  /** Shows a resource's whole history from its card's "View history", in place of the filters. */
  onViewHistory: (resourceId: string) => void;
  /** Follows the oldest event as the last row, where the log ends. */
  listEnd?: React.ReactNode;
  /** Left out until the first page is there, as in the other tables. */
  footer?: React.ReactNode;
};

/**
 * The audit log's rows between headings and a footer that stay in view: the table takes the height it is given, and its
 * rows scroll in it.
 */
export function AuditLogsTable({
  events,
  environments,
  isLoading,
  isRefreshing = false,
  pageSize,
  selectedEventId,
  onSelect,
  onFilter,
  onViewHistory,
  listEnd,
  footer,
}: AuditLogsTableProps) {
  return (
    <div className="border-base bg-base flex flex-col overflow-hidden rounded-lg border">
      <Table
        isLoading={isLoading}
        loadingRow={<AuditLogSkeletonRow />}
        loadingRowsCount={pageSize}
        containerClassname="@container overflow-auto rounded-none border-0 shadow-none"
      >
        <TableHeader>
          <TableRow>
            {COLUMNS.map((column) => (
              <TableHead key={column} className="text-fg-subtle text-label-xsmall-plus h-9 px-3 font-medium">
                {column}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        {!isLoading && (
          <TableBody className={cn('transition-opacity duration-200 ease-out', isRefreshing && 'opacity-60')}>
            {events.map((event) => (
              <AuditLogRow
                key={event.id}
                event={event}
                environments={environments}
                isSelected={event.id === selectedEventId}
                onSelect={onSelect}
                onFilter={onFilter}
                onViewHistory={onViewHistory}
              />
            ))}
            {listEnd && (
              <TableRow>
                <TableCell colSpan={COLUMNS.length} className="p-0">
                  {/* Stays in the middle of what shows when the columns are wider and scroll sideways, as on a phone. */}
                  <div className="sticky left-0 max-w-[100cqw]">{listEnd}</div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        )}
      </Table>
      {/* Outside the part that scrolls. In it, the footer would take its width from `100cqw`, which counts the vertical
          scrollbar too, so it would be wider than what shows and make the table scroll sideways. */}
      {footer && <div className="border-neutral-alpha-200 border-t">{footer}</div>}
    </div>
  );
}

function AuditLogRow({
  event,
  environments,
  isSelected,
  onSelect,
  onFilter,
  onViewHistory,
}: {
  event: IAuditEventSummary;
  environments: IEnvironment[];
  isSelected: boolean;
  onSelect: (event: IAuditEventSummary) => void;
  onFilter: (patch: Partial<AuditLogFilters>) => void;
  onViewHistory: (resourceId: string) => void;
}) {
  const occurredAt = new Date(event.occurredAt);

  return (
    // A row takes keyboard focus and opens with Enter or Space, as it opens on a click.
    <TableRow
      tabIndex={0}
      data-audit-event-row={event.id}
      aria-current={isSelected ? 'true' : undefined}
      className={cn(
        'group cursor-pointer outline-none transition-colors duration-150 ease-out hover:bg-neutral-50',
        // A row that takes focus scrolls clear of the headings, which stay in view over the rows.
        'scroll-mt-9',
        // outline-none leaves Tailwind's outline style at none, so the focus outline names its style again.
        'focus-visible:bg-neutral-50 focus-visible:outline-1 focus-visible:outline-solid focus-visible:-outline-offset-1 focus-visible:outline-neutral-950',
        isSelected && 'bg-subtle'
      )}
      onClick={() => onSelect(event)}
      onKeyDown={(keyEvent) => {
        // Keys pressed in the row's cards stay theirs.
        if (keyEvent.target === keyEvent.currentTarget && (keyEvent.key === 'Enter' || keyEvent.key === ' ')) {
          keyEvent.preventDefault();
          onSelect(event);
        }
      }}
    >
      <TableCell className={cn(CELL, 'whitespace-nowrap')}>
        <AuditTimeHoverCard date={occurredAt}>
          <span className="text-paragraph-xsmall text-fg-subtle">{DATE_FORMAT.format(occurredAt)}</span>
          <span className="text-fg-muted font-code text-label-xsmall-plus ml-2 tracking-[-0.24px]">
            {TIME_FORMAT.format(occurredAt)}
          </span>
        </AuditTimeHoverCard>
      </TableCell>
      <TableCell className={CELL}>
        <AuditActorHoverCard event={event} environments={environments} onFilter={onFilter}>
          <ActorCell event={event} />
        </AuditActorHoverCard>
      </TableCell>
      <TableCell className={CELL}>
        <AuditEventHoverCard event={event} onFilter={onFilter}>
          <EventChip action={event.action} />
        </AuditEventHoverCard>
      </TableCell>
      <TableCell className={CELL}>
        <AuditResourceHoverCard event={event} environments={environments} onViewHistory={onViewHistory}>
          <ResourceCell resource={event.resource} />
        </AuditResourceHoverCard>
      </TableCell>
      <TableCell className={CELL}>
        <EnvironmentCell
          environment={event.environment}
          environments={environments}
          touched={touchedEnvironmentsOf(event, environments)}
        />
      </TableCell>
      <TableCell className={cn(CELL, 'whitespace-nowrap')}>
        {event.ip ? (
          // Gives way, like the Resource cell, down to any IPv4 address in full; a cut IPv6 address shows on hover.
          <div className="grid min-w-[108px] grid-cols-[minmax(0,max-content)] justify-start">
            <TruncatedText className="text-fg-subtle font-code text-label-xsmall-plus tracking-[-0.24px]">
              {event.ip}
            </TruncatedText>
          </div>
        ) : (
          <span className="text-fg-muted text-paragraph-xsmall">—</span>
        )}
      </TableCell>
    </TableRow>
  );
}

function AuditLogSkeletonRow() {
  return (
    <TableRow>
      {COLUMNS.map((column) => (
        <TableCell key={column} className={CELL}>
          <Skeleton className="h-4 w-24 rounded" />
        </TableCell>
      ))}
    </TableRow>
  );
}
