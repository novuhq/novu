import { useOrganization } from '@clerk/react';
import { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';
import { getPersistedPageSize, usePersistedPageSize } from '@/hooks/use-persisted-page-size';
import { getMaxAvailableLogsDateRange, resolveLogsDateRange } from '@/utils/logs-filters.utils';

const LOGS_TABLE_ID = 'logs-table';

export interface LogsFilters {
  status: string[];
  transactionId: string;
  endpoint: string; // Part of the route pattern, such as '/v1/subscribers'
  /**
   * One exact route pattern. Only links set it, such as the Copilot's Activity results (`get_trigger_requests`); the
   * endpoint filter shows it, and a typed endpoint replaces it.
   */
  urlPattern: string;
  method: string; // One HTTP method, such as 'GET'
  apiKeyLast4: string; // The last 4 characters of the secret key that made the request
  dateRange: string; // Period such as '7d'; the URL's when the plan allows it, otherwise the longest one it allows
  source: string; // Request origin ('http' | 'inbound_email'); empty means all sources, as when the filter is off
}

/** The filters kept in the URL as one trimmed value under their own name; an empty one is left out. */
const VALUE_FILTER_PARAMS = [
  'transactionId',
  'endpoint',
  'urlPattern',
  'method',
  'apiKeyLast4',
  'source',
] as const satisfies readonly (keyof LogsFilters)[];

/** Every filter param, and `createdGte`: a timestamp the period replaced, which older links still carry. */
const FILTER_PARAMS = ['status', ...VALUE_FILTER_PARAMS, 'dateRange', 'createdGte'];

/** Writes the filters given into the URL params and keeps the others. */
function writeFilterChanges(params: URLSearchParams, changes: Partial<LogsFilters>): void {
  if (changes.status) {
    params.delete('status');

    for (const status of changes.status) {
      params.append('status', status);
    }
  }

  for (const param of VALUE_FILTER_PARAMS) {
    const value = changes[param]?.trim();

    if (value) {
      params.set(param, value);
    } else if (value === '') {
      params.delete(param);
    }
  }

  // A typed endpoint replaces the exact route a link set.
  if (changes.endpoint !== undefined) {
    params.delete('urlPattern');
  }

  if (changes.dateRange) {
    params.set('dateRange', changes.dateRange);
  }

  params.delete('createdGte');
}

export interface LogsUrlState {
  selectedLogId: string | null;
  handleLogSelect: (logId: string) => void;
  currentPage: number;
  limit: number;
  handleNext: () => void;
  handlePrevious: () => void;
  handleFirst: () => void;
  handlePageSizeChange: (newLimit: number) => void;
  filters: LogsFilters;
  /** Sets the filters given and keeps the others. */
  handleFiltersChange: (changes: Partial<LogsFilters>) => void;
  clearFilters: () => void;
  hasActiveFilters: boolean;
}

type UseLogsUrlStateOptions = {
  isSourceFilterEnabled?: boolean;
};

export function useLogsUrlState({ isSourceFilterEnabled = true }: UseLogsUrlStateOptions = {}): LogsUrlState {
  const [searchParams, setSearchParams] = useSearchParams();
  const { organization } = useOrganization();
  const { subscription } = useFetchSubscription();
  const selectedLogId = searchParams.get('selectedLogId');
  const { setPageSize: setPersistedPageSize } = usePersistedPageSize({
    tableId: LOGS_TABLE_ID,
    defaultPageSize: 20,
  });

  const maxAvailableLogsDateRange = useMemo(
    () =>
      getMaxAvailableLogsDateRange({
        organization,
        subscription,
      }),
    [organization, subscription]
  );

  const handleLogSelect = useCallback(
    (logId: string) => {
      const newParams = new URLSearchParams(searchParams);

      if (logId === selectedLogId) {
        newParams.delete('selectedLogId');
      } else {
        newParams.set('selectedLogId', logId);
      }

      setSearchParams(newParams, { replace: true });
    },
    [selectedLogId, searchParams, setSearchParams]
  );

  const defaultLimit = getPersistedPageSize(LOGS_TABLE_ID, 20);

  const currentPage = parseInt(searchParams.get('page') || '1', 10);
  const limit = parseInt(searchParams.get('limit') || defaultLimit.toString(), 10);

  const handleNext = useCallback(() => {
    setSearchParams((prev) => {
      prev.set('page', (currentPage + 1).toString());
      return prev;
    });
  }, [currentPage, setSearchParams]);

  const handlePrevious = useCallback(() => {
    setSearchParams((prev) => {
      prev.set('page', (currentPage - 1).toString());
      return prev;
    });
  }, [currentPage, setSearchParams]);

  const handleFirst = useCallback(() => {
    setSearchParams((prev) => {
      prev.delete('page');

      return prev;
    });
  }, [setSearchParams]);

  const handlePageSizeChange = useCallback(
    (newLimit: number) => {
      setPersistedPageSize(newLimit);
      setSearchParams((prev) => {
        prev.set('limit', newLimit.toString());
        prev.delete('page');

        return prev;
      });
    },
    [setSearchParams, setPersistedPageSize]
  );

  const filters = useMemo((): LogsFilters => {
    const readValue = (param: (typeof VALUE_FILTER_PARAMS)[number]) => searchParams.get(param)?.trim() ?? '';

    return {
      status: searchParams.getAll('status'),
      transactionId: readValue('transactionId'),
      endpoint: readValue('endpoint'),
      urlPattern: readValue('urlPattern'),
      method: readValue('method'),
      apiKeyLast4: readValue('apiKeyLast4'),
      dateRange: resolveLogsDateRange({ dateRange: searchParams.get('dateRange'), organization, subscription }),
      source: isSourceFilterEnabled ? readValue('source') : '',
    };
  }, [searchParams, organization, subscription, isSourceFilterEnabled]);

  const handleFiltersChange = useCallback(
    (changes: Partial<LogsFilters>) => {
      setSearchParams((prev) => {
        writeFilterChanges(prev, changes);
        // Reset to first page when filters change
        prev.delete('page');

        return prev;
      });
    },
    [setSearchParams]
  );

  const clearFilters = useCallback(() => {
    setSearchParams((prev) => {
      // Without `dateRange` the table shows the default period.
      for (const param of FILTER_PARAMS) {
        prev.delete(param);
      }

      prev.delete('page');

      return prev;
    });
  }, [setSearchParams]);

  useEffect(() => {
    if (isSourceFilterEnabled || !searchParams.has('source')) {
      return;
    }

    setSearchParams((prev) => {
      prev.delete('source');

      return prev;
    });
  }, [isSourceFilterEnabled, searchParams, setSearchParams]);

  const hasActiveFilters = useMemo(() => {
    return (
      filters.status.length > 0 ||
      filters.dateRange !== maxAvailableLogsDateRange ||
      VALUE_FILTER_PARAMS.some((param) => filters[param] !== '')
    );
  }, [filters, maxAvailableLogsDateRange]);

  return useMemo(
    () => ({
      selectedLogId,
      handleLogSelect,
      currentPage,
      limit,
      handleNext,
      handlePrevious,
      handleFirst,
      handlePageSizeChange,
      filters,
      handleFiltersChange,
      clearFilters,
      hasActiveFilters,
    }),
    [
      selectedLogId,
      handleLogSelect,
      currentPage,
      limit,
      handleNext,
      handlePrevious,
      handleFirst,
      handlePageSizeChange,
      filters,
      handleFiltersChange,
      clearFilters,
      hasActiveFilters,
    ]
  );
}
