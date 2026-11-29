import { useMemo } from 'react';
import { CopilotCanvasToastBar } from './copilot-canvas-toast-bar';
import { collectChangeRows, getCardTurnSteps, getCardTurnWorkflowId } from './copilot-steps';
import { useCopilotWebChat } from './copilot-web-chat-context';
import { getOpenReviewActions } from './copilot-web-chat-utils';

/** The canvas toast of the web-chat sidebar: Cancel while the Copilot works, Keep all / Discard on its review card. */
export function CopilotWebChatCanvasToast() {
  const { chat, isBusy, stop, sendCardAction, pendingReviewMessageId, pageContext } = useCopilotWebChat();
  const messages = chat?.messages;
  const workflowId = pageContext?.workflowId;
  const review = useMemo(() => {
    const thread = messages ?? [];
    const { keep, revert } = getOpenReviewActions(thread);
    const sourceMessageId = keep?.sourceMessageId ?? revert?.sourceMessageId;
    // A chat resumed from the history can hold another workflow's review, which this canvas does not show.
    if (!sourceMessageId || getCardTurnWorkflowId(thread, sourceMessageId) !== workflowId) return {};

    return { keep, revert, changeCount: collectChangeRows(getCardTurnSteps(thread, sourceMessageId)).length };
  }, [messages, workflowId]);
  // A review click is answered with a note, not an edit: the bar keeps the review, its buttons locked, until it lands.
  const isEditing = isBusy && !pendingReviewMessageId;
  const isReviewing = !isEditing && !!(review.keep || review.revert);
  const { keep, revert } = review;

  return (
    <CopilotCanvasToastBar
      isVisible={isEditing || isReviewing}
      variant={isEditing ? 'running' : 'reviewing'}
      changeCount={review.changeCount}
      // Stopping lasts until the agent's current step ends, so a second Cancel has nothing to add.
      isCancelDisabled={!!chat?.isStopping}
      isActionPending={isBusy}
      onCancel={stop}
      onKeepAll={keep ? () => void sendCardAction(keep) : undefined}
      onDiscard={revert ? () => void sendCardAction(revert) : undefined}
    />
  );
}
