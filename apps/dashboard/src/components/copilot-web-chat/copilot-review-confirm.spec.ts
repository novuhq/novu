import { CopilotReviewActionEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  isSavedAfterCopilot,
  isUndoingReviewAction,
  parseReviewButtonValue,
  withConfirmedUpdatedAt,
} from './copilot-review-confirm';

const SNAPSHOT_ID = '6759a1f0c2b4d5e6f7a8b9c0';
const COPILOT_SAVED_AT = '2026-12-10T09:00:00.000Z';
const VALUE = JSON.stringify({ snapshotId: SNAPSHOT_ID, copilotSavedAt: COPILOT_SAVED_AT });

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

describe('parseReviewButtonValue', () => {
  it("reads the snapshot and the Copilot's last save", () => {
    expect(parseReviewButtonValue(VALUE)).toEqual({ snapshotId: SNAPSHOT_ID, copilotSavedAt: COPILOT_SAVED_AT });
  });

  it.each([
    ['a card from before, with the snapshot id alone', SNAPSHOT_ID],
    ['an all-digit snapshot id from before', '123456789012345678901234'],
  ])('reads %s as the snapshot, with no save', (_title, value) => {
    expect(parseReviewButtonValue(value)).toEqual({ snapshotId: value });
  });

  it('reads nothing from no value', () => {
    expect(parseReviewButtonValue(undefined)).toEqual({});
  });
});

describe('isSavedAfterCopilot', () => {
  it('is true once the workflow was saved after the Copilot', () => {
    expect(isSavedAfterCopilot('2026-12-10T09:00:00.001Z', COPILOT_SAVED_AT)).toBe(true);
  });

  it("is false while the workflow's last save is the Copilot's", () => {
    expect(isSavedAfterCopilot(COPILOT_SAVED_AT, COPILOT_SAVED_AT)).toBe(false);
  });
});

describe('withConfirmedUpdatedAt', () => {
  it('adds the save the user agreed to undo and keeps the rest of the value', () => {
    expect(JSON.parse(withConfirmedUpdatedAt(VALUE, '2026-12-10T09:05:00.000Z'))).toEqual({
      snapshotId: SNAPSHOT_ID,
      copilotSavedAt: COPILOT_SAVED_AT,
      confirmedUpdatedAt: '2026-12-10T09:05:00.000Z',
    });
  });
});
