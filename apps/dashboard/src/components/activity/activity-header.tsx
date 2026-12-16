import { blocksResend, IActivity } from '@novu/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { RiCloseLine, RiRouteFill } from 'react-icons/ri';
import { getActivityList, resendWorkflowRun } from '@/api/activity';
import { BroomSparkle } from '@/components/icons/broom-sparkle';
import { Button } from '@/components/primitives/button';
import { showErrorToast, showSuccessToast } from '@/components/primitives/sonner-helpers';
import { Tooltip, TooltipTrigger } from '@/components/primitives/tooltip';
import { DataPrivacyTooltipContent } from '@/components/settings/data-privacy-info';
import { useEnvironment } from '@/context/environment/hooks';
import { fadeIn } from '@/utils/animation';
import { QueryKeys } from '@/utils/query-keys';
import { cn } from '@/utils/ui';
import { RepeatPlay } from '../icons/repeat-play';

/** Why Resend is off for a run Filter changed. The API refuses such a run with the same message (409). */
const RESEND_FILTERED_TOOLTIP = 'Can’t resend. Sensitive values were filtered.';

type ActivityHeaderProps = {
  className?: string;
  activity?: IActivity;
  onTransactionIdChange?: (transactionId: string, activityId: string) => void;
  onClose?: () => void;
  /** Opens the page Copilot with a question about this run; the button shows only when it is passed. */
  onAskCopilot?: () => void;
};

export const ActivityHeader = ({
  className,
  activity,
  onTransactionIdChange,
  onClose,
  onAskCopilot,
}: ActivityHeaderProps) => {
  const queryClient = useQueryClient();
  const { currentEnvironment } = useEnvironment();
  const workflowExists = !!activity?.template;
  // The same rule as the API's 409: a value filtered in the payload or overrides would be resent as `[filtered]`.
  const isResendFiltered = blocksResend(activity?.redaction?.filtered);

  const { mutate: handleResend, isPending } = useMutation({
    mutationFn: async () => {
      if (!activity) throw new Error('No activity data available');

      if (!currentEnvironment) {
        throw new Error('No environment selected');
      }

      const {
        data: { transactionId: newTransactionId },
      } = await resendWorkflowRun(activity._id, currentEnvironment);

      if (!newTransactionId) {
        throw new Error(
          `Workflow ${activity.template?.name} cannot be triggered. Ensure that it is active and requires not further actions`
        );
      }

      return newTransactionId;
    },
    onSuccess: async (newTransactionId) => {
      showSuccessToast(
        `A new notification has been triggered with transaction ID: ${newTransactionId}`,
        'Notification resent successfully'
      );

      const checkAndUpdateTransaction = async () => {
        if (currentEnvironment) {
          const { data: activities } = await getActivityList({
            environment: currentEnvironment,
            page: 0,
            limit: 1,
            filters: {
              transactionId: newTransactionId,
            },
          });

          if (activities.length > 0) {
            queryClient.invalidateQueries({
              queryKey: [QueryKeys.fetchActivities, activity?._environmentId],
            });
            onTransactionIdChange?.(newTransactionId, activities[0]._id);
          }
        }
      };

      setTimeout(checkAndUpdateTransaction, 1000);
    },
    onError: (error: Error) => {
      showErrorToast(
        error.message || 'There was an error triggering the resend workflow.',
        'Failed to trigger resend workflow'
      );
    },
  });

  const resendButton = (
    <Button
      variant="secondary"
      mode="ghost"
      size="2xs"
      onClick={() => handleResend()}
      // Disabled, it only fades and keeps its colours; while loading it keeps the loader's look
      className="h-[20px] [&:disabled:not(.loading)]:text-text-sub [&:disabled:not(.loading)]:opacity-45"
      isLoading={isPending}
      disabled={isResendFiltered}
      type="button"
      trailingIcon={RepeatPlay}
    >
      Resend
    </Button>
  );

  return (
    <motion.header
      {...fadeIn}
      className={cn(
        'bg-bg-weak border-stroke-soft flex items-center justify-between gap-1.5 border-b px-2 py-1.5',
        className
      )}
    >
      <div className="flex items-center gap-1.5">
        <RiRouteFill className="h-3 w-3" />
        <span className="text-foreground-950 text-sm font-medium">Workflow run</span>
      </div>

      <div className="flex items-center gap-1.5">
        {onAskCopilot && (
          <Button
            variant="secondary"
            mode="ghost"
            size="2xs"
            onClick={onAskCopilot}
            className="h-[20px]"
            type="button"
            leadingIcon={BroomSparkle}
          >
            Ask Copilot
          </Button>
        )}
        {activity &&
          workflowExists &&
          (isResendFiltered ? (
            // A disabled button takes no hover, so a wrapper carries the tooltip.
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex shrink-0">{resendButton}</span>
              </TooltipTrigger>
              <DataPrivacyTooltipContent side="top" align="end">
                {RESEND_FILTERED_TOOLTIP}
              </DataPrivacyTooltipContent>
            </Tooltip>
          ) : (
            resendButton
          ))}
        {onClose && (
          <Button
            variant="secondary"
            mode="ghost"
            size="2xs"
            onClick={onClose}
            className="h-[20px]"
            type="button"
            trailingIcon={RiCloseLine}
          ></Button>
        )}
      </div>
    </motion.header>
  );
};
