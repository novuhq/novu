import { useOrganization } from '@clerk/react';
import { CalendarIcon } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/primitives/badge';
import { FacetedFormFilter } from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '@/components/primitives/tooltip';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';
import { buildLogsDateFilters } from '@/utils/logs-filters.utils';
import { ROUTES } from '@/utils/routes';
import { IS_CLOUD } from '../../config';
import { toApiKeyLast4, toApiKeyLast4Filter } from './api-key-ending';
import { LogsTextFilter } from './logs-text-filter';
import { type LogsFilters, REQUEST_METHODS, toRouteFilter } from './logs-url-params';

interface RequestsFiltersProps {
  filters: LogsFilters;
  onFiltersChange: (changes: Partial<LogsFilters>) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
  /** The Type filter's options; the filter is shown when there is more than HTTP. */
  sourceOptions?: { label: string; value: string }[];
}

const STATUS_OPTIONS = [
  { label: '200 OK', value: '200' },
  { label: '201 Created', value: '201' },
  { label: '400 Bad Request', value: '400' },
  { label: '401 Unauthorized', value: '401' },
  { label: '403 Forbidden', value: '403' },
  { label: '404 Not Found', value: '404' },
  { label: '408 Request Timeout', value: '408' },
  { label: '422 Unprocessable Entity', value: '422' },
  { label: '424 Failed Dependency', value: '424' },
  { label: '429 Too Many Requests', value: '429' },
  { label: '500 Internal Server Error', value: '500' },
  { label: '502 Bad Gateway', value: '502' },
  { label: '503 Service Unavailable', value: '503' },
];

const METHOD_OPTIONS = REQUEST_METHODS.map((method) => ({ label: method, value: method }));

const UpgradeCtaIcon: React.ComponentType<{ className?: string }> = () => {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to={ROUTES.SETTINGS_BILLING + '?utm_source=logs-retention'}
          className="block flex items-center justify-center transition-all duration-200 hover:scale-105"
        >
          <Badge color="purple" size="sm" variant="lighter">
            Upgrade
          </Badge>
        </Link>
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent>Upgrade your plan to unlock extended retention periods</TooltipContent>
      </TooltipPortal>
    </Tooltip>
  );
};

export function RequestsFilters({
  filters,
  onFiltersChange,
  onClearFilters,
  hasActiveFilters,
  sourceOptions = [],
}: RequestsFiltersProps) {
  const { organization } = useOrganization();
  const { subscription } = useFetchSubscription();

  const maxLogsRetentionOptions = useMemo(() => {
    const missingSubscription = !subscription && IS_CLOUD;

    if (!organization || missingSubscription) {
      return [];
    }

    return buildLogsDateFilters({
      organization,
      apiServiceLevel: subscription?.apiServiceLevel,
    }).map((option) => ({
      ...option,
      icon: option.disabled ? UpgradeCtaIcon : undefined,
    }));
  }, [organization, subscription]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <FacetedFormFilter
        size="small"
        type="single"
        hideClear
        hideSearch
        hideTitle
        title="Time period"
        options={maxLogsRetentionOptions}
        selected={filters.dateRange ? [filters.dateRange] : []}
        onSelect={([dateRange]) => onFiltersChange({ dateRange })}
        icon={CalendarIcon}
      />
      <LogsTextFilter
        title="Transaction ID"
        value={filters.transactionId}
        onChange={(transactionId) => onFiltersChange({ transactionId })}
        placeholder="Search by transaction ID..."
      />
      <FacetedFormFilter
        size="small"
        type="multi"
        title="Status"
        placeholder="Filter by status"
        options={STATUS_OPTIONS}
        selected={filters.status}
        onSelect={(status) => onFiltersChange({ status })}
      />
      <LogsTextFilter
        title="Endpoint"
        // A link's exact route shows here until the user types an endpoint.
        value={filters.endpoint || filters.urlPattern}
        toValue={toRouteFilter}
        onChange={(endpoint) => onFiltersChange({ endpoint })}
        placeholder="Search by endpoint, e.g. /v1/subscribers"
      />
      <FacetedFormFilter
        size="small"
        type="single"
        title="Method"
        hideSearch
        options={METHOD_OPTIONS}
        selected={filters.method ? [filters.method] : []}
        onSelect={([method = '']) => onFiltersChange({ method })}
      />
      <LogsTextFilter
        title="Key ending"
        value={filters.apiKeyLast4}
        normalize={toApiKeyLast4}
        toValue={toApiKeyLast4Filter}
        onChange={(apiKeyLast4) => onFiltersChange({ apiKeyLast4 })}
        placeholder="Last 4 characters of the secret key"
      />
      {sourceOptions.length > 1 && (
        <FacetedFormFilter
          size="small"
          type="single"
          title="Type"
          placeholder="Filter by type"
          options={sourceOptions}
          selected={filters.source ? [filters.source] : []}
          onSelect={([source = '']) => onFiltersChange({ source })}
        />
      )}
      {hasActiveFilters && (
        <button onClick={onClearFilters} className="text-foreground-600 hover:text-foreground-950 text-sm font-medium">
          Clear filters
        </button>
      )}
    </div>
  );
}
