import type { IActivity } from '@novu/shared';
import { BroomSparkle } from '@/components/icons/broom-sparkle';
import { TableCell, TableRow } from '@/components/primitives/table';
import { getSubscriberNameOrId } from '@/components/subscribers/utils';
import { formatDateSimple } from '@/utils/format-date';
import { cn } from '@/utils/ui';
import { ActivityStatusBadge } from './status-badge';
import { StepIndicators } from './step-indicators';

type ActivityTableRowProps = {
  activity: IActivity;
  isSelected?: boolean;
  onClick?: (activityId: string) => void;
  /** Opens the run and asks the Copilot about it; absent where the Activity Copilot doesn't show. */
  onAskCopilot?: (run: Pick<IActivity, '_id' | 'jobs'>) => void;
  className?: string;
};

function truncateText(text: string, maxLength: number = 26): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + '...';
}

export function ActivityTableRow({ activity, isSelected, onClick, onAskCopilot, className }: ActivityTableRowProps) {
  const handleClick = () => {
    onClick?.(activity._id);
  };

  // While Hide hides the name, the pill and its title show the subscriber ID instead.
  const subscriberDisplay = getSubscriberNameOrId(activity.subscriber);
  const truncatedTransactionId = truncateText(activity.transactionId);
  const truncatedSubscriberDisplay = subscriberDisplay ? truncateText(subscriberDisplay) : '';

  return (
    <TableRow
      className={cn('group relative cursor-pointer hover:bg-neutral-50', isSelected && 'bg-neutral-50', className)}
      onClick={handleClick}
    >
      <TableCell className="p-1.5">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-col">
            <span className="text-foreground-950 text-label-xs flex items-center gap-1">
              <div className="relative flex items-center justify-center gap-0.5">
                <ActivityStatusBadge jobs={activity.jobs} />
              </div>
              {activity.template?.name || 'Deleted workflow'}
            </span>
            <span className="text-foreground-400 text-[10px] leading-[14px]">
              <div
                className="bg-bg-weak font-code inline-block rounded-sm px-1.5"
                title={`${activity.transactionId}${subscriberDisplay ? ` • ${subscriberDisplay}` : ''}`}
              >
                {truncatedTransactionId}
                {truncatedSubscriberDisplay ? ` • ${truncatedSubscriberDisplay}` : ''}
              </div>
            </span>
          </div>
          {onAskCopilot && (
            <button
              type="button"
              aria-label="Ask Copilot about this run"
              title="Ask Copilot about this run"
              onClick={(event) => {
                event.stopPropagation();
                onAskCopilot(activity);
              }}
              className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-md opacity-0 transition-opacity hover:bg-bg-soft focus-visible:opacity-100 group-hover:opacity-100"
            >
              <BroomSparkle className="size-3.5" />
            </button>
          )}
        </div>
      </TableCell>

      <TableCell className="flex flex-col p-1.5 text-right">
        <span className="text-text-soft font-code mb-0.5 text-[11px] font-normal leading-normal">
          {formatDateSimple(activity.createdAt)}
        </span>
        <div className="ml-auto gap-1 text-right">
          <StepIndicators jobs={activity.jobs} size="sm" />
        </div>
      </TableCell>
    </TableRow>
  );
}
