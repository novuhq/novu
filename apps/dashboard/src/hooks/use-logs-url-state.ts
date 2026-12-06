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
   * endpoint filter shows it and replaces it once edited.
   */
  urlPattern: string;
  method: string; // One HTTP method, such as 'GET'
  apiKeyLast4: string; // The last 4 characters of the secret key that made the request
  dateRange: string; // Period such as '7d'; the URL's when the plan allows it, otherwise the longest one it allows
  source: string; // Request origin filter ('http' | 'inbound_email'); empty means all sources
}

/** The filters kept in the URL as one value under their own name; an empty one is left out. */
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
  handleFiltersChange: (newFilters: LogsFilters) => void;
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

  // Filter state
  const filters = useMemo(
    (): LogsFilters => ({
      status: searchParams.getAll('status'),
      transactionId: searchParams.get('transactionId') || '',
      endpoint: searchParams.get('endpoint') || '',
      urlPattern: searchParams.get('urlPattern') || '',
      method: searchParams.get('method') || '',
      apiKeyLast4: searchParams.get('apiKeyLast4') || '',
      dateRange: resolveLogsDateRange({ dateRange: searchParams.get('dateRange'), organization, subscription }),
      source: searchParams.get('source') || '',
    }),
    [searchParams, organization, subscription]
  );

  const handleFiltersChange = useCallback(
    (newFilters: LogsFilters) => {
      setSearchParams((prev) => {
        for (const param of FILTER_PARAMS) {
          prev.delete(param);
        }

        for (const status of newFilters.status) {
          prev.append('status', status);
        }

        for (const param of VALUE_FILTER_PARAMS) {
          if (newFilters[param].trim()) {
            prev.set(param, newFilters[param]);
          }
        }

        if (newFilters.dateRange) {
          prev.set('dateRange', newFilters.dateRange);
        }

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
    if (isSourceFilterEnabled || filters.source.trim() === '') {
      return;
    }

    setSearchParams((prev) => {
      prev.delete('source');

      return prev;
    });
  }, [isSourceFilterEnabled, filters.source, setSearchParams]);

  const hasActiveFilters = useMemo(() => {
    return (
      filters.status.length > 0 ||
      filters.dateRange !== maxAvailableLogsDateRange ||
      VALUE_FILTER_PARAMS.some((param) => (param !== 'source' || isSourceFilterEnabled) && filters[param].trim() !== '')
    );
  }, [filters, maxAvailableLogsDateRange, isSourceFilterEnabled]);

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
