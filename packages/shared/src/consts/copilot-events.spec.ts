import { describe, expect, it } from 'vitest';

import {
  buildCopilotFixActionId,
  COPILOT_ASK_ACTION_ID,
  CopilotReviewActionEnum,
  isCopilotPromptActionId,
  parseCopilotFixActionId,
} from './copilot-events';

const WORKFLOW_ID = '64b7f0c2a1b2c3d4e5f60718';

describe('Copilot fix action ids', () => {
  it('names the workflow, and the step of an issue on a step', () => {
    expect(parseCopilotFixActionId(buildCopilotFixActionId(WORKFLOW_ID, 'email-step'))).toEqual({
      workflowId: WORKFLOW_ID,
      stepId: 'email-step',
    });
    expect(parseCopilotFixActionId(buildCopilotFixActionId(WORKFLOW_ID))).toEqual({ workflowId: WORKFLOW_ID });
  });

  it('keeps a stepId that holds a colon', () => {
    expect(parseCopilotFixActionId(buildCopilotFixActionId(WORKFLOW_ID, 'a:b'))).toEqual({
      workflowId: WORKFLOW_ID,
      stepId: 'a:b',
    });
  });

  it('reads no issue from any other id', () => {
    expect(parseCopilotFixActionId(COPILOT_ASK_ACTION_ID)).toBeUndefined();
    expect(parseCopilotFixActionId('copilot.fixed')).toBeUndefined();
    expect(parseCopilotFixActionId('copilot.fix')).toBeUndefined();
    expect(parseCopilotFixActionId(CopilotReviewActionEnum.KEEP)).toBeUndefined();
  });
});

describe('isCopilotPromptActionId', () => {
  it('is true for asks and fixes only', () => {
    expect(isCopilotPromptActionId(COPILOT_ASK_ACTION_ID)).toBe(true);
    expect(isCopilotPromptActionId(buildCopilotFixActionId(WORKFLOW_ID, 'email-step'))).toBe(true);
    expect(isCopilotPromptActionId(buildCopilotFixActionId(WORKFLOW_ID))).toBe(true);
    expect(isCopilotPromptActionId(CopilotReviewActionEnum.REVERT)).toBe(false);
    expect(isCopilotPromptActionId('submit')).toBe(false);
  });
});
