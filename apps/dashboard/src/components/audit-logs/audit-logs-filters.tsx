import { AUDIT_ACTION_GROUPS, AuditActionGroupEnum, AuditSourceEnum, type IEnvironment } from '@novu/shared';
import { useMemo } from 'react';
import { RiStackLine } from 'react-icons/ri';
import type { AuditActorsQuery } from '@/api/audit-logs';
import type {
  FilterGroupSelection,
  FilterOption,
} from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { FacetedFormFilter } from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { type AuditLogFilters, environmentQueryOf } from '@/hooks/use-audit-logs-url-state';
import { useFetchAuditActors } from '@/hooks/use-fetch-audit-events';
import { buildEdgeFadeMask, useHorizontalScrollEdges } from '@/hooks/use-horizontal-scroll-edges';
import { checkedEnvironmentsOf, nextEnvironmentsOf, scopeOptionsOf } from './audit-environment-filter';
import {
  checkedActionsOf,
  eventFilterLabelsOf,
  groupOfLabel,
  groupStateOf,
  nextEventFilterOf,
  toggleGroup,
} from './audit-event-filter';
import {
  AUDIT_ACTION_GROUP_LABELS,
  AUDIT_SOURCE_LABELS,
  auditActorFilterValue,
  formatAuditActorFilterLabel,
  formatAuditActorName,
} from './audit-log-format';
import { AuditLogsTimeRangeFilter } from './audit-logs-time-range-filter';

const EVENT_OPTIONS: FilterOption[] = (Object.keys(AUDIT_ACTION_GROUPS) as AuditActionGroupEnum[]).flatMap((group) =>
  AUDIT_ACTION_GROUPS[group].map((action) => ({
    value: action,
    label: action,
    group: AUDIT_ACTION_GROUP_LABELS[group],
  }))
);

const SOURCE_OPTIONS: FilterOption[] = Object.values(AuditSourceEnum).map((source) => ({
  value: source,
  label: AUDIT_SOURCE_LABELS[source],
}));

/** How far the filters fade at an edge they scroll past. */
const FADE_WIDTH_PX = 24;

type AuditLogsFiltersProps = {
  filters: AuditLogFilters;
  onFiltersChange: (patch: Partial<AuditLogFilters>) => void;
  onReset: () => void;
  showReset: boolean;
  environments: IEnvironment[];
  /** The chosen time range, so the Actor filter lists who acted in it. */
  occurredRange: Pick<AuditActorsQuery, 'occurredGte' | 'occurredLte'>;
};

export function AuditLogsFilters({
  filters,
  onFiltersChange,
  onReset,
  showReset,
  environments,
  occurredRange,
}: AuditLogsFiltersProps) {
  const {
    data: actors,
    isLoading: isLoadingActors,
    isError: hasActorsError,
    isFetching: isFetchingActors,
    refetch: refetchActors,
  } = useFetchAuditActors({ ...occurredRange, ...environmentQueryOf(filters.environments) });
  const { ref: rowRef, canScrollLeft, canScrollRight } = useHorizontalScrollEdges<HTMLDivElement>();

  // Scope: the organization's own events, such as members and billing, and each environment's; several can be picked.
  const scopeOptions = useMemo(() => scopeOptionsOf(environments), [environments]);

  // A group's heading picks every action of its kinds, such as `integration.*`, so events added later are included.
  const checkedEvents = useMemo(() => checkedActionsOf(filters.actions), [filters.actions]);
  const eventGroupSelection = useMemo<FilterGroupSelection>(
    () => ({
      stateOf: (label) => {
        const group = groupOfLabel(label);

        return group ? groupStateOf(group, filters.actions) : false;
      },
      onToggle: (label) => {
        const group = groupOfLabel(label);

        if (group) {
          onFiltersChange({ actions: toggleGroup(group, filters.actions) });
        }
      },
    }),
    [filters.actions, onFiltersChange]
  );

  const actorOptions = useMemo<FilterOption[]>(() => {
    const options = (actors ?? []).map((actor) => ({
      value: auditActorFilterValue(actor),
      label: actor.email && actor.name ? `${actor.name} (${actor.email})` : formatAuditActorName(actor),
    }));

    // Keep the chosen actor listed even when they didn't act in the current range.
    if (filters.actor && !options.some((option) => option.value === filters.actor)) {
      options.unshift({ value: filters.actor, label: formatAuditActorFilterLabel(filters.actor) });
    }

    return options;
  }, [actors, filters.actor]);

  // 2 px above and below: the first line of 28 px chips keeps the centre of the 32 px buttons beside it.
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 py-0.5 @max-xl:flex-nowrap">
      {/* Where the bar is narrow, as on a phone, the filters stay on one line and scroll sideways. The row reaches 4 px
          past them on every side, so it doesn't cut their focus rings. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: follows the filters' focus as it bubbles; the row takes no input */}
      <div
        ref={rowRef}
        className="nv-no-scrollbar contents @max-xl:-m-1 @max-xl:flex @max-xl:items-center @max-xl:gap-2 @max-xl:overflow-x-auto @max-xl:scroll-px-6 @max-xl:p-1"
        style={{ maskImage: buildEdgeFadeMask(canScrollLeft, canScrollRight, FADE_WIDTH_PX) }}
        onFocus={({ currentTarget, target }) => {
          // The browser can leave a filter that takes keyboard focus past the edge. Focus in the filters' menus bubbles
          // here too, and isn't the row's.
          if (currentTarget.contains(target) && target.matches(':focus-visible')) {
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        }}
      >
        <div className="flex items-center">
          <AuditLogsTimeRangeFilter
            value={{ dateRange: filters.dateRange, from: filters.from, to: filters.to }}
            onChange={onFiltersChange}
            className="rounded-r-none"
          />
          <FacetedFormFilter
            size="small"
            type="multi"
            hideClear
            hideSearch
            hideTitle
            title="Scope"
            options={scopeOptions}
            selected={checkedEnvironmentsOf(filters.environments)}
            onSelect={(checked) => onFiltersChange({ environments: nextEnvironmentsOf(filters.environments, checked) })}
            icon={RiStackLine}
            className="-ml-px rounded-l-none"
          />
        </div>
        <FacetedFormFilter
          size="small"
          type="single"
          title="Actor"
          placeholder="Search actors..."
          options={actorOptions}
          isLoading={isLoadingActors || (hasActorsError && isFetchingActors)}
          loadError={
            hasActorsError && !isFetchingActors
              ? { message: 'Couldn’t load actors.', onRetry: () => refetchActors() }
              : undefined
          }
          selected={filters.actor ? [filters.actor] : []}
          onSelect={([value]) => onFiltersChange({ actor: value === filters.actor ? '' : (value ?? '') })}
        />
        <FacetedFormFilter
          size="small"
          type="multi"
          title="Event"
          placeholder="Search events..."
          options={EVENT_OPTIONS}
          optionLabelClassName="font-code tracking-[-0.24px]"
          selected={checkedEvents}
          selectedLabels={eventFilterLabelsOf(filters.actions)}
          onSelect={(checked) => onFiltersChange({ actions: nextEventFilterOf(filters.actions, checked) })}
          groupSelection={eventGroupSelection}
        />
        <FacetedFormFilter
          size="small"
          type="multi"
          title="Source"
          hideSearch
          options={SOURCE_OPTIONS}
          selected={filters.sources}
          onSelect={(sources) => onFiltersChange({ sources })}
        />
        <FacetedFormFilter
          size="small"
          type="text"
          title="Resource ID"
          placeholder="A resource's ID, or a workflow's identifier"
          value={filters.resourceId}
          onChange={(resourceId) => onFiltersChange({ resourceId: resourceId.trim() })}
        />
        <FacetedFormFilter
          size="small"
          type="text"
          title="IP address"
          placeholder="An IP address, or part of one"
          value={filters.ip}
          onChange={(ip) => onFiltersChange({ ip: ip.trim() })}
        />
      </div>
      {showReset && (
        <button
          type="button"
          onClick={onReset}
          className="text-fg-muted hover:text-fg-subtle text-label-xsmall-plus px-1 transition-colors duration-200 ease-out"
        >
          Reset
        </button>
      )}
    </div>
  );
}
