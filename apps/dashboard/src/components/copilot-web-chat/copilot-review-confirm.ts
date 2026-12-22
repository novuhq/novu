import { CopilotReviewActionEnum } from '@novu/shared';

/**
 * The review actions that put the whole workflow back as the review found it, so they would also undo a save made after
 * the Copilot's last one.
 */
export type CopilotUndoingReviewAction = CopilotReviewActionEnum.REVERT | CopilotReviewActionEnum.TRY_AGAIN;

export function isUndoingReviewAction(actionId: string): actionId is CopilotUndoingReviewAction {
  return actionId === CopilotReviewActionEnum.REVERT || actionId === CopilotReviewActionEnum.TRY_AGAIN;
}

/**
 * Whether the workflow was saved after the review card was posted. The agent posts the card once the Copilot's last
 * save is done, so a later save is someone else's change, which a Discard or Try again would undo too.
 */
export function isSavedAfterReviewCard(workflowUpdatedAt: string, cardPostedAt: string): boolean {
  return new Date(workflowUpdatedAt).getTime() > new Date(cardPostedAt).getTime();
}

/**
 * The click's value with the workflow `updatedAt` the user agreed to undo, which the agent then reverts over. The
 * review buttons carry the snapshot id alone: the API swaps a button with a longer value for an opaque token.
 */
export function withConfirmedUpdatedAt(snapshotId: string, confirmedUpdatedAt: string): string {
  return JSON.stringify({ snapshotId, confirmedUpdatedAt });
}

export const COPILOT_REVIEW_CONFIRM_COPY: Record<
  CopilotUndoingReviewAction,
  { title: string; description: string; confirmLabel: string }
> = {
  [CopilotReviewActionEnum.REVERT]: {
    title: 'Discard all changes?',
    description: "This workflow was edited after the Copilot's suggestions. Discarding will also undo those edits.",
    confirmLabel: 'Discard all',
  },
  [CopilotReviewActionEnum.TRY_AGAIN]: {
    title: 'Undo all changes and try again?',
    description: "This workflow was edited after the Copilot's suggestions. Trying again will also undo those edits.",
    confirmLabel: 'Undo all and try again',
  },
};
