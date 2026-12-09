/** biome-ignore-all lint/correctness/useUniqueElementIds: expected */
import { CopilotPageEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { buildRequestsViewing } from '@/components/activity/activity-copilot';
import { useRegisterCopilotPageView } from '@/components/copilot-web-chat';
import { ResizablePanel, ResizablePanelGroup } from '@/components/primitives/resizable';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/primitives/table';
import { TablePaginationFooter } from '@/components/primitives/table-pagination-footer';
import { UpdatedAgo } from '@/components/updated-ago';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useFetchRequestLogs } from '@/hooks/use-fetch-request-logs';
import { useLogsUrlState } from '@/hooks/use-logs-url-state';
import { useTelemetry } from '@/hooks/use-telemetry';
import { TelemetryEvent } from '@/utils/telemetry';
import type { RequestLog } from '../../types/logs';
import { LogsDetailPanel } from './logs-detail-panel';
import { RequestLogsEmptyState } from './logs-empty-state';
import { RequestsFilters } from './logs-filters';
import { LogsTableRow } from './logs-table-row';
import { LogsTableSkeletonRow } from './logs-table-skeleton-row';
import { getSourceOptions } from './logs-url-params';

type RequestsTableProps = {
  onLogClick?: (log: RequestLog) => void;
};

export function RequestsTable({ onLogClick }: RequestsTableProps) {
  const track = useTelemetry();
  const isInboundLogsEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_INBOUND_LOGS_ENABLED, false);
  const isAgentWebhookLogsEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_AGENT_WEBHOOK_LOGS_ENABLED, false);
  const sourceOptions = useMemo(
    () => getSourceOptions({ isInboundLogsEnabled, isAgentWebhookLogsEnabled }),
    [isInboundLogsEnabled, isAgentWebhookLogsEnabled]
  );
  const isSourceFilterEnabled = sourceOptions.length > 1;

  const {
    selectedLogId,
    handleLogSelect,
    handleNext,
    handlePrevious,
    handleFiltersChange,
    handlePageSizeChange,
    clearFilters,
    hasActiveFilters,
    currentPage,
    limit,
    filters,
  } = useLogsUrlState({ isSourceFilterEnabled });

  const {
    data: logsResponse,
    isPending,
    refetch,
  } = useFetchRequestLogs({
    page: currentPage - 1,
    limit: limit,
    status: filters.status,
    transactionId: filters.transactionId || undefined,
    endpoint: filters.endpoint || undefined,
    urlPattern: filters.urlPattern || undefined,
    method: filters.method || undefined,
    apiKeyLast4: filters.apiKeyLast4 || undefined,
    dateRange: filters.dateRange,
    // With no source but HTTP to choose from, only HTTP rows are requested so the
    // existing experience is unchanged. Otherwise an empty source means
    // "all sources" and a chosen value narrows the list.
    source: isSourceFilterEnabled ? filters.source || undefined : 'http',
  });

  // Remounting the filters on Clear filters drops a text report still waiting for its typing pause.
  const [filtersKey, setFiltersKey] = useState(0);
  const handleClearFilters = () => {
    clearFilters();
    setFiltersKey((key) => key + 1);
  };

  const logsData = logsResponse?.data || [];
  const totalCount = logsResponse?.total || 0;

  // Track last updated time
  const [lastUpdated, setLastUpdated] = useState(new Date());

  useEffect(() => {
    if (logsResponse) {
      setLastUpdated(new Date());
    }
  }, [logsResponse]);

  const paginationState = useMemo(() => {
    const totalPages = totalCount > 0 ? Math.ceil(totalCount / limit) : 1;
    const hasNext = totalCount > 0 && currentPage < totalPages;
    const hasPrevious = currentPage > 1;

    return { hasNext, hasPrevious, totalPages };
  }, [totalCount, limit, currentPage]);

  const selectedLog = selectedLogId ? logsData.find((log: RequestLog) => log.id === selectedLogId) : undefined;
  const [searchParams] = useSearchParams();
  useRegisterCopilotPageView(CopilotPageEnum.ACTIVITY, {
    viewing: buildRequestsViewing(
      searchParams,
      selectedLogId ? { id: selectedLogId, method: selectedLog?.method, path: selectedLog?.path } : undefined,
      filters.dateRange
    ),
  });

  const handleRowClick = (log: RequestLog) => {
    const logId = log.id;
    handleLogSelect(logId);
    onLogClick?.(log);

    track(TelemetryEvent.REQUEST_LOG_ENTRY_CLICKED, {
      urlPattern: log.urlPattern,
      method: log.method,
    });
  };

  const handleRefresh = async () => {
    await refetch();
    setLastUpdated(new Date());
  };

  if (!isPending && logsData.length === 0 && !hasActiveFilters) {
    return <RequestLogsEmptyState />;
  }

  return (
    <div className="flex h-full flex-col p-2.5">
      <div className="flex items-center justify-between">
        <RequestsFilters
          key={filtersKey}
          filters={filters}
          onFiltersChange={handleFiltersChange}
          onClearFilters={handleClearFilters}
          hasActiveFilters={hasActiveFilters}
          sourceOptions={sourceOptions}
        />
        <UpdatedAgo lastUpdated={lastUpdated} onRefresh={handleRefresh} />
      </div>

      <div className="relative flex h-full min-h-full flex-1 pt-2.5">
        <ResizablePanelGroup orientation="horizontal" className="gap-2" autoSaveId="logs-table-panel-group">
          <ResizablePanel defaultSize="50%" minSize="50%" id="logs-table-panel">
            <div className="flex h-full flex-col overflow-hidden">
              <div className="flex-1 overflow-auto">
                <Table isLoading={isPending} loadingRow={<LogsTableSkeletonRow />} loadingRowsCount={8}>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-text-strong h-8 px-2 py-0">Requests</TableHead>
                      <TableHead className="h-8 w-[200px] px-2 py-0"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logsData.map((log: RequestLog) => {
                      const logId = log.id;
                      return (
                        <LogsTableRow
                          key={logId}
                          log={log}
                          onClick={handleRowClick}
                          isSelected={selectedLogId === logId}
                        />
                      );
                    })}
                  </TableBody>
                  {(paginationState.hasNext || paginationState.hasPrevious || logsData.length > 0) && (
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2} className="p-0">
                          <TablePaginationFooter
                            pageSize={limit}
                            currentPageItemsCount={logsData.length}
                            onPreviousPage={handlePrevious}
                            onNextPage={handleNext}
                            onPageSizeChange={handlePageSizeChange}
                            hasPreviousPage={paginationState.hasPrevious}
                            hasNextPage={paginationState.hasNext}
                            itemName="requests"
                            totalCount={totalCount}
                            pageSizeOptions={[10, 20, 50]}
                          />
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  )}
                </Table>
              </div>

              {!isPending && logsData.length === 0 && hasActiveFilters && (
                <div className="flex flex-1 items-center justify-center">
                  <div className="text-center">
                    <p className="text-foreground-600 mb-2">No requests found matching your filters</p>
                    <button
                      onClick={handleClearFilters}
                      className="text-foreground-950 hover:text-foreground-600 text-sm font-medium underline"
                    >
                      Clear filters
                    </button>
                  </div>
                </div>
              )}
            </div>
          </ResizablePanel>

          <ResizablePanel defaultSize="50%" minSize="35%" maxSize="50%" id="logs-detail-panel">
            <motion.div
              key={selectedLogId || 'empty'}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.2 }}
              className="border-stroke-soft h-full overflow-auto rounded-lg border bg-white"
            >
              <LogsDetailPanel log={selectedLog} />
            </motion.div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </div>
  );
}
