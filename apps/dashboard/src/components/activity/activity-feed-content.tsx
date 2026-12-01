/** biome-ignore-all lint/correctness/useUniqueElementIds: expected */
import { CopilotPageEnum, type IActivity, JobStatusEnum } from '@novu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { buildWorkflowRunsViewing } from '@/components/activity/activity-copilot';
import { ActivityError } from '@/components/activity/activity-error';
import { ActivityFilters } from '@/components/activity/activity-filters';
import { ActivityHeader } from '@/components/activity/activity-header';
import { ActivityLogs } from '@/components/activity/activity-logs';
import { ActivityPanel } from '@/components/activity/activity-panel';
import { ActivitySkeleton } from '@/components/activity/activity-skeleton';
import { ActivityTable } from '@/components/activity/activity-table';
import { ActivityOverview } from '@/components/activity/components/activity-overview';
import { defaultActivityFilters } from '@/components/activity/constants';
import { getActivityStatus } from '@/components/activity/helpers';
import {
  getWorkflowRunQuestion,
  useActiveCopilotPage,
  useCopilotEntry,
  useRegisterCopilotPageView,
} from '@/components/copilot-web-chat';
import { ResizablePanel, ResizablePanelGroup } from '@/components/primitives/resizable';
import { UpdatedAgo } from '@/components/updated-ago';
import { useEnvironment } from '@/context/environment/hooks';
import { useActivityUrlState } from '@/hooks/use-activity-url-state';
import { usePullActivity } from '@/hooks/use-pull-activity';
import { ActivityFiltersData } from '@/types/activity';
import { areActivityDateRangesEqual } from '@/utils/activityFilters';
import { QueryKeys } from '@/utils/query-keys';
import { cn } from '../../utils/ui';
import { EmptyTopicsIllustration } from '../topics/empty-topics-illustration';

type ActivityFeedContentProps = {
  initialFilters?: Partial<ActivityFiltersData>;
  hideFilters?: Array<'dateRange' | 'workflows' | 'channels' | 'transactionId' | 'subscriberId' | 'topicKey'>;
  className?: string;
  contentHeight?: string;
  onTriggerWorkflow?: () => void;
};

export function ActivityFeedContent({
  initialFilters = {},
  hideFilters = [],
  className,
  contentHeight = 'h-[calc(100vh-140px)]',
  onTriggerWorkflow,
}: ActivityFeedContentProps) {
  const { activityItemId, filters, filterValues, handleActivitySelect, handleFiltersChange } = useActivityUrlState();
  const { activity, isPending, isPlaceholderData, error } = usePullActivity(activityItemId);
  const [searchParams] = useSearchParams();
  const [showDetailPanel, setShowDetailPanel] = useState(false);
  const onListStateChange = useCallback((hasActivities: boolean) => setShowDetailPanel(hasActivities), []);

  const queryClient = useQueryClient();
  const { currentEnvironment } = useEnvironment();

  // Track last updated time for the activities list
  const [lastUpdated, setLastUpdated] = useState(new Date());

  useEffect(() => {
    setLastUpdated(new Date());
  }, [filters]);

  // Merge initial filters with current filters
  const mergedFilterValues = useMemo(
    () => ({
      ...defaultActivityFilters,
      ...initialFilters,
      ...filterValues,
    }),
    [initialFilters, filterValues]
  );

  const mergedFilters = useMemo(
    () => ({
      ...filters,
      // Apply initial filters that should always be present
      ...(initialFilters.workflows?.length && { workflows: initialFilters.workflows }),
      ...(initialFilters.subscriberId && { subscriberId: initialFilters.subscriberId }),
      ...(initialFilters.topicKey && { topicKey: initialFilters.topicKey }),
    }),
    [filters, initialFilters]
  );

  const hasActiveFilters = Object.entries(mergedFilters).some(([key, value]) => {
    // Ignore dateRange as it's always present
    if (key === 'dateRange') return false;

    // Ignore initial filters that are always applied
    if (key === 'workflows' && initialFilters.workflows?.length) {
      return Array.isArray(value) && value.length > (initialFilters.workflows?.length || 0);
    }

    if (key === 'subscriberId' && initialFilters.subscriberId) {
      return value !== initialFilters.subscriberId;
    }

    if (key === 'topicKey' && initialFilters.topicKey) {
      return value !== initialFilters.topicKey;
    }

    // For arrays, check if they have any items
    if (Array.isArray(value)) return value.length > 0;

    // For other values, check if they exist
    return !!value;
  });

  const handleClearFilters = () => {
    handleFiltersChange({
      ...defaultActivityFilters,
      ...initialFilters,
    });
  };

  const hasChanges = useMemo(() => {
    const baseFilters = { ...defaultActivityFilters, ...initialFilters };
    return (
      !areActivityDateRangesEqual(mergedFilterValues.dateRange, baseFilters.dateRange) ||
      mergedFilterValues.channels.length > 0 ||
      mergedFilterValues.workflows.length > (baseFilters.workflows?.length || 0) ||
      mergedFilterValues.transactionId !== (baseFilters.transactionId || '') ||
      mergedFilterValues.subscriberId !== (baseFilters.subscriberId || '') ||
      mergedFilterValues.severity.length > 0
    );
  }, [mergedFilterValues, initialFilters]);

  const handleTransactionIdChange = useCallback(
    (newTransactionId: string, activityId?: string) => {
      if (activityId) {
        handleActivitySelect(activityId);
      } else {
        handleFiltersChange({
          ...mergedFilterValues,
          ...(newTransactionId && { transactionId: newTransactionId }),
        });
      }
    },
    [mergedFilterValues, handleFiltersChange, handleActivitySelect]
  );

  const handleRefresh = async () => {
    await queryClient.invalidateQueries({ queryKey: [QueryKeys.fetchActivities, currentEnvironment?._id] });
    setLastUpdated(new Date());
  };

  // Only on the Activity page: inside the workflow editor these register nothing and the button stays hidden.
  const openRun = activity && activity._id === activityItemId ? activity : undefined;
  const runQuestion = activityItemId
    ? getWorkflowRunQuestion(!!openRun && getActivityStatus(openRun.jobs) === JobStatusEnum.FAILED)
    : undefined;
  useRegisterCopilotPageView(CopilotPageEnum.ACTIVITY, {
    viewing: buildWorkflowRunsViewing(
      searchParams,
      activityItemId ? { id: activityItemId, workflowName: openRun?.template?.name } : undefined
    ),
    question: runQuestion,
  });
  const openCopilot = useCopilotEntry();
  const isActivityCopilotShown = useActiveCopilotPage() === CopilotPageEnum.ACTIVITY;
  const handleAskCopilot =
    isActivityCopilotShown && openCopilot && runQuestion ? () => openCopilot({ prefill: runQuestion }) : undefined;
  // Opening the run attaches it, as the side panel registers it with the Copilot. Selecting the open run would close it.
  const handleAskCopilotAboutRun =
    isActivityCopilotShown && openCopilot
      ? (run: Pick<IActivity, '_id' | 'jobs'>) => {
          if (run._id !== activityItemId) handleActivitySelect(run._id);
          openCopilot({ prefill: getWorkflowRunQuestion(getActivityStatus(run.jobs) === JobStatusEnum.FAILED) });
        }
      : undefined;

  return (
    <div className={cn('p-2.5', className)}>
      <div className="flex items-center justify-between pb-2.5 gap-2">
        <ActivityFilters
          filters={mergedFilterValues}
          onFiltersChange={handleFiltersChange}
          onReset={handleClearFilters}
          showReset={hasChanges}
          hide={hideFilters}
          className="pb-0"
        />
        <UpdatedAgo lastUpdated={lastUpdated} onRefresh={handleRefresh} />
      </div>
      <div className={`relative flex ${contentHeight}`}>
        <ResizablePanelGroup orientation="horizontal" className="gap-2" autoSaveId="activity-feed-panel-group">
          <ResizablePanel
            defaultSize="50%"
            minSize="35%"
            className="h-full transition-[flex-basis] duration-300 ease-out"
            id="activity-table-panel"
          >
            <ActivityTable
              selectedActivityId={activityItemId}
              onActivitySelect={handleActivitySelect}
              filters={mergedFilters}
              hasActiveFilters={hasActiveFilters}
              onClearFilters={handleClearFilters}
              onTriggerWorkflow={onTriggerWorkflow}
              onListStateChange={onListStateChange}
              onAskCopilot={handleAskCopilotAboutRun}
            />
          </ResizablePanel>

          {showDetailPanel && (
            <ResizablePanel
              defaultSize="50%"
              minSize="35%"
              maxSize="50%"
              className="overflow-hidden"
              id="activity-detail-panel"
            >
              <AnimatePresence mode="wait">
                <motion.div
                  key={activityItemId ? 'activity-detail' : 'activity-empty'}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.25, ease: [0.25, 0.1, 0.25, 1] }}
                  className="border-stroke-soft h-full overflow-auto rounded-lg border bg-white"
                >
                  {activityItemId ? (
                    <ActivityPanel>
                      {isPending ? (
                        <ActivitySkeleton />
                      ) : error || !activity ? (
                        <ActivityError />
                      ) : (
                        <>
                          <ActivityHeader
                            activity={activity}
                            isPlaceholder={isPlaceholderData}
                            onTransactionIdChange={handleTransactionIdChange}
                            onAskCopilot={handleAskCopilot}
                          />
                          <ActivityOverview activity={activity} />
                          <ActivityLogs activity={activity} onActivitySelect={handleActivitySelect} />
                        </>
                      )}
                    </ActivityPanel>
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-6 text-center">
                      <EmptyTopicsIllustration />
                      <p className="text-text-soft text-paragraph-sm max-w-[60ch]">
                        Nothing to show,
                        <br />
                        Select a log on the left to view detailed info here
                      </p>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </ResizablePanel>
          )}
        </ResizablePanelGroup>
      </div>
    </div>
  );
}
