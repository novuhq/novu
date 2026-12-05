import { AUDIT_ACTION_GROUPS, AuditActionGroupEnum, AuditSourceEnum, type IEnvironment } from '@novu/shared';
import { CalendarIcon } from 'lucide-react';
import { useMemo } from 'react';
import { RiStackLine } from 'react-icons/ri';
import type { FilterOption } from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { FacetedFormFilter } from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { AUDIT_LOG_DATE_RANGES, type AuditLogFilters } from '@/hooks/use-audit-logs-url-state';
import { useFetchAuditActors } from '@/hooks/use-fetch-audit-events';
import {
  AUDIT_ACTION_GROUP_LABELS,
  AUDIT_SOURCE_LABELS,
  auditActorFilterValue,
  formatAuditActorFilterLabel,
  formatAuditActorName,
} from './audit-log-format';

const ALL_ENVIRONMENTS = 'all';

const DATE_RANGE_OPTIONS: FilterOption[] = AUDIT_LOG_DATE_RANGES.map(({ value, label }) => ({ value, label }));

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

type AuditLogsFiltersProps = {
  filters: AuditLogFilters;
  onFiltersChange: (patch: Partial<AuditLogFilters>) => void;
  onReset: () => void;
  showReset: boolean;
  environments: IEnvironment[];
  /** Start of the chosen time range, so the Actor filter lists who acted in it. */
  occurredGte: string;
};

export function AuditLogsFilters({
  filters,
  onFiltersChange,
  onReset,
  showReset,
  environments,
  occurredGte,
}: AuditLogsFiltersProps) {
  const environmentIds = filters.environmentId ? [filters.environmentId] : undefined;
  const {
    data: actors,
    isLoading: isLoadingActors,
    isError: hasActorsError,
    isFetching: isFetchingActors,
    refetch: refetchActors,
  } = useFetchAuditActors({ occurredGte, environmentIds });

  const environmentOptions = useMemo<FilterOption[]>(
    () => [
      { value: ALL_ENVIRONMENTS, label: 'All environments' },
      ...environments.map((environment) => ({ value: environment._id, label: environment.name })),
    ],
    [environments]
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

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center">
        <FacetedFormFilter
          size="small"
          type="single"
          hideClear
          hideSearch
          hideTitle
          title="Time period"
          options={DATE_RANGE_OPTIONS}
          selected={[filters.dateRange]}
          onSelect={([value]) => onFiltersChange({ dateRange: value })}
          icon={CalendarIcon}
          className="rounded-r-none"
        />
        <FacetedFormFilter
          size="small"
          type="single"
          hideClear
          hideSearch
          hideTitle
          title="Environment"
          options={environmentOptions}
          selected={[filters.environmentId || ALL_ENVIRONMENTS]}
          onSelect={([value]) => onFiltersChange({ environmentId: value === ALL_ENVIRONMENTS ? '' : value })}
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
        selected={filters.actions}
        onSelect={(actions) => onFiltersChange({ actions })}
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
        placeholder="The exact IP address"
        value={filters.ip}
        onChange={(ip) => onFiltersChange({ ip: ip.trim() })}
      />
      {showReset && (
        <button
          type="button"
          onClick={onReset}
          className="text-text-soft hover:text-text-sub text-label-xs px-1 transition-colors duration-200 ease-out"
        >
          Reset
        </button>
      )}
    </div>
  );
}
