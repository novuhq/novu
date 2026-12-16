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
 * What the agent puts on the review buttons: the snapshot they act on, and the workflow's `updatedAt` after the Copilot's
 * last save. A card from before carries the snapshot id alone.
 */
export function parseReviewButtonValue(value: string | undefined): { snapshotId?: string; copilotSavedAt?: string } {
  if (!value) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return { snapshotId: value };
  }
  if (!parsed || typeof parsed !== 'object') return { snapshotId: value };

  const { snapshotId, copilotSavedAt } = parsed as { snapshotId?: unknown; copilotSavedAt?: unknown };

  return {
    snapshotId: typeof snapshotId === 'string' ? snapshotId : undefined,
    copilotSavedAt: typeof copilotSavedAt === 'string' ? copilotSavedAt : undefined,
  };
}

/** Whether the workflow was saved after the Copilot's last save. */
export function isSavedAfterCopilot(workflowUpdatedAt: string, copilotSavedAt: string): boolean {
  return new Date(workflowUpdatedAt).getTime() > new Date(copilotSavedAt).getTime();
}

/** The button's value with the workflow `updatedAt` the user agreed to undo, which the agent then reverts over. */
export function withConfirmedUpdatedAt(value: string, confirmedUpdatedAt: string): string {
  return JSON.stringify({ ...JSON.parse(value), confirmedUpdatedAt });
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
