import { type ReactNode, useEffect, useRef, useState } from 'react';
import { getWorkflow } from '@/api/workflows';
import { ConfirmationModal } from '@/components/confirmation-modal';
import { useEnvironment } from '@/context/environment/hooks';
import {
  COPILOT_REVIEW_CONFIRM_COPY,
  type CopilotUndoingReviewAction,
  isSavedAfterReviewCard,
  isUndoingReviewAction,
  withConfirmedUpdatedAt,
} from './copilot-review-confirm';
import { getReviewWorkflowId } from './copilot-steps';
import { useCopilotWebChat } from './copilot-web-chat-context';
import type { CopilotCardAction } from './copilot-web-chat-utils';

/** A Discard or Try again waiting in the dialog, with the save the user would agree to undo already on it. */
type PendingConfirm = { actionId: CopilotUndoingReviewAction; confirmed: CopilotCardAction };

/**
 * Sends a click on the review card or the canvas toast. Discard and Try again put the whole workflow back as the review
 * found it, so when the workflow was saved after the review card was posted (the agent posts it once the Copilot's last
 * save is done) they first ask whether to undo that save too, and the click then carries the save the user agreed to
 * undo. The agent still checks: a save after that one, or a click the dashboard couldn't check, gets its warning in the
 * chat. `onSend` runs once the click goes out.
 */
export function useCopilotReviewAction({ onSend }: { onSend?: () => void } = {}): {
  sendReviewAction: (action: CopilotCardAction) => Promise<void>;
  isChecking: boolean;
  confirmDialog: ReactNode;
} {
  const { chat, sendCardAction } = useCopilotWebChat();
  const { currentEnvironment } = useEnvironment();
  const [isChecking, setIsChecking] = useState(false);
  const [pending, setPending] = useState<PendingConfirm>();
  // The chat the card or toast shows, unset once it unmounts: a click still being checked when the user switches chats
  // is dropped, as `sendCardAction` sends to whichever chat is open by then.
  const conversationIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    conversationIdRef.current = chat?.conversationId;

    return () => {
      conversationIdRef.current = undefined;
    };
  }, [chat?.conversationId]);

  const send = (action: CopilotCardAction) => {
    void sendCardAction(action);
    onSend?.();
  };

  /** The workflow's `updatedAt` when it was saved after the review card was posted. */
  const findLaterSave = async (sourceMessageId: string): Promise<string | undefined> => {
    const messages = chat?.messages ?? [];
    const cardPostedAt = messages.find((message) => message.id === sourceMessageId)?.createdAt;
    const workflowId = getReviewWorkflowId(messages, sourceMessageId);
    if (!cardPostedAt || !workflowId || !currentEnvironment) return undefined;

    setIsChecking(true);
    try {
      const { updatedAt } = await getWorkflow({ environment: currentEnvironment, workflowSlug: workflowId });

      return isSavedAfterReviewCard(updatedAt, cardPostedAt) ? updatedAt : undefined;
    } catch {
      // Unread (another environment's workflow, a network error): the agent's own check warns in the chat.
      return undefined;
    } finally {
      setIsChecking(false);
    }
  };

  const sendReviewAction = async (action: CopilotCardAction) => {
    const { actionId, value } = action;
    const conversationId = conversationIdRef.current;
    const updatedAt =
      isUndoingReviewAction(actionId) && value ? await findLaterSave(action.sourceMessageId) : undefined;
    if (conversationIdRef.current !== conversationId) return;
    if (!updatedAt || !value || !isUndoingReviewAction(actionId)) {
      send(action);

      return;
    }

    setPending({ actionId, confirmed: { ...action, value: withConfirmedUpdatedAt(value, updatedAt) } });
  };

  const copy = pending && COPILOT_REVIEW_CONFIRM_COPY[pending.actionId];
  const confirmDialog = pending && copy && (
    <ConfirmationModal
      open
      onOpenChange={(open) => {
        if (!open) setPending(undefined);
      }}
      onConfirm={() => {
        setPending(undefined);
        send(pending.confirmed);
      }}
      title={copy.title}
      description={copy.description}
      confirmButtonText={copy.confirmLabel}
      confirmButtonVariant="error"
    />
  );

  return { sendReviewAction, isChecking, confirmDialog };
}
