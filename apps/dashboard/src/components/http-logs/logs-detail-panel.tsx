import { motion } from 'motion/react';
import { RequestLog, RequestLogSource } from '../../types/logs';
import { LogsDetailContent } from './logs-detail-content';
import { RequestLogDetailEmptyState } from './logs-detail-empty';
import { LogsDetailError } from './logs-detail-error';
import { LogsDetailHeader } from './logs-detail-header';
import { LogsDetailSkeleton } from './logs-detail-skeleton';
import { RequestTracesContent } from './request-traces-content';
import { WorkflowRunsContent } from './workflow-runs-content';

const TRIGGER_PATHS = new Set(['/v1/events/trigger', '/v1/events/trigger/bulk', '/v1/events/trigger/broadcast']);

type LogsDetailPanelProps = {
  log?: RequestLog;
  isLoading?: boolean;
  error?: boolean;
};

export function LogsDetailPanel({ log, isLoading, error }: LogsDetailPanelProps) {
  if (isLoading) {
    return <LogsDetailSkeleton />;
  }

  if (error) {
    return <LogsDetailError />;
  }

  if (!log) {
    return <RequestLogDetailEmptyState />;
  }

  // Workflow runs are found by the transaction id. A trigger the API rejected has none, so it shows its trace only.
  const isTriggerRequest = TRIGGER_PATHS.has(log.path);
  const shouldShowWorkflowRuns = isTriggerRequest && Boolean(log.transactionId);
  const shouldShowTracesOnly =
    log.source === RequestLogSource.INBOUND_EMAIL || (isTriggerRequest && !shouldShowWorkflowRuns);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="flex h-full flex-col overflow-hidden"
    >
      <LogsDetailHeader />
      <LogsDetailContent log={log} />
      {shouldShowWorkflowRuns && <WorkflowRunsContent log={log} />}
      {shouldShowTracesOnly && <RequestTracesContent log={log} />}
    </motion.div>
  );
}
