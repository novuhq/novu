import { useMemo } from 'react';
import { CopilotCanvasToastBar } from './copilot-canvas-toast-bar';
import { collectChangeRows, getReviewTurnSteps, getReviewWorkflowId } from './copilot-steps';
import { useCopilotWebChat } from './copilot-web-chat-context';
import { getOpenReviewActions } from './copilot-web-chat-utils';
import { useCopilotReviewAction } from './use-copilot-review-action';

/** The canvas toast of the web-chat sidebar: Cancel while the Copilot works, Keep all / Discard on its review card. */
export function CopilotWebChatCanvasToast() {
  const { chat, isBusy, stop, pendingReviewMessageId, pageContext } = useCopilotWebChat();
  const { sendReviewAction, isChecking, confirmDialog } = useCopilotReviewAction();
  const messages = chat?.messages;
  const workflowId = pageContext?.workflowId;
  const review = useMemo(() => {
    const thread = messages ?? [];
    const { keep, revert } = getOpenReviewActions(thread);
    const sourceMessageId = keep?.sourceMessageId ?? revert?.sourceMessageId;
    // A chat resumed from the history can hold another workflow's review, which this canvas does not show.
    if (!sourceMessageId || getReviewWorkflowId(thread, sourceMessageId) !== workflowId) return {};

    return { keep, revert, changeCount: collectChangeRows(getReviewTurnSteps(thread, sourceMessageId)).length };
  }, [messages, workflowId]);
  // A review click is answered with a note, not an edit: the bar keeps the review, its buttons locked, until it lands.
  const isEditing = isBusy && !pendingReviewMessageId;
  const isReviewing = !isEditing && !!(review.keep || review.revert);
  const { keep, revert } = review;

  return (
    <>
      <CopilotCanvasToastBar
        isVisible={isEditing || isReviewing}
        variant={isEditing ? 'running' : 'reviewing'}
        changeCount={review.changeCount}
        // Stopping lasts until the agent's current step ends, so a second Cancel has nothing to add.
        isCancelDisabled={!!chat?.isStopping}
        isActionPending={isBusy || isChecking}
        onCancel={stop}
        onKeepAll={keep ? () => void sendReviewAction(keep) : undefined}
        onDiscard={revert ? () => void sendReviewAction(revert) : undefined}
      />
      {confirmDialog}
    </>
  );
}
