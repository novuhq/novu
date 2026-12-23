import { CopilotReviewActionEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { isSavedAfterReviewCard, isUndoingReviewAction, withConfirmedUpdatedAt } from './copilot-review-confirm';

const SNAPSHOT_ID = '6759a1f0c2b4d5e6f7a8b9c0';
const CARD_POSTED_AT = '2026-12-10T09:00:00.000Z';

describe('isUndoingReviewAction', () => {
  it.each([
    [CopilotReviewActionEnum.REVERT, true],
    [CopilotReviewActionEnum.TRY_AGAIN, true],
    [CopilotReviewActionEnum.KEEP, false],
    ['open-docs', false],
  ])('is %s → %s', (actionId, expected) => {
    expect(isUndoingReviewAction(actionId)).toBe(expected);
  });
});

describe('isSavedAfterReviewCard', () => {
  it('is true once the workflow was saved after the review card was posted', () => {
    expect(isSavedAfterReviewCard('2026-12-10T09:00:00.001Z', CARD_POSTED_AT)).toBe(true);
  });

  it("is false while the workflow's last save is the Copilot's, from before the card", () => {
    expect(isSavedAfterReviewCard('2026-12-10T08:59:57.000Z', CARD_POSTED_AT)).toBe(false);
  });

  it('is false when the card has no time to compare with', () => {
    expect(isSavedAfterReviewCard('2026-12-10T09:05:00.000Z', 'not a date')).toBe(false);
  });
});

describe('withConfirmedUpdatedAt', () => {
  it('sends the snapshot with the save the user agreed to undo', () => {
    expect(JSON.parse(withConfirmedUpdatedAt(SNAPSHOT_ID, '2026-12-10T09:05:00.000Z'))).toEqual({
      snapshotId: SNAPSHOT_ID,
      confirmedUpdatedAt: '2026-12-10T09:05:00.000Z',
    });
  });
});
