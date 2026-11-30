import type { AgentMessage, AgentMessagePart } from '@novu/js';
import {
  COPILOT_STEP_EVENT,
  COPILOT_WORKFLOW_UPDATED_EVENT,
  CopilotReviewActionEnum,
  type CopilotStepEventData,
  CopilotWorkflowChangeEnum,
  type CopilotWorkflowStepChange,
  StepTypeEnum,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  collectChangeRows,
  collectTurnSteps,
  getCanvasChanges,
  getReviewTurnSteps,
  getReviewWorkflowId,
  getThoughtSeconds,
  openReviewReachesLoadedStart,
  readCopilotStepEvent,
} from './copilot-steps';

const CREATED_AT = '2026-11-26T00:00:00.000Z';

function userMessage(id: string, text = 'Add a digest'): AgentMessage {
  return { id, role: 'user', parts: [{ type: 'text', text, state: 'done' }], createdAt: CREATED_AT, status: 'sent' };
}

function assistantMessage(id: string, parts: AgentMessagePart[]): AgentMessage {
  return { id, role: 'assistant', parts, createdAt: CREATED_AT, status: 'sent' };
}

function stepPart(data: Partial<CopilotStepEventData> & Pick<CopilotStepEventData, 'id' | 'label'>): AgentMessagePart {
  return { type: 'data', name: COPILOT_STEP_EVENT, data: { elapsedMs: 1000, ...data } };
}

function reviewCard(id: string, snapshotId = 'snap_1'): AgentMessage {
  const button = (actionId: CopilotReviewActionEnum) => ({
    type: 'button' as const,
    id: actionId,
    label: actionId,
    value: snapshotId,
  });

  return assistantMessage(id, [
    {
      type: 'card',
      sourceMessageId: id,
      card: {
        type: 'card',
        children: [
          {
            type: 'actions',
            children: [
              button(CopilotReviewActionEnum.KEEP),
              button(CopilotReviewActionEnum.REVERT),
              button(CopilotReviewActionEnum.TRY_AGAIN),
            ],
          },
        ],
      },
    },
  ]);
}

function noteCard(id: string): AgentMessage {
  return assistantMessage(id, [
    {
      type: 'card',
      sourceMessageId: id,
      card: { type: 'card', children: [{ type: 'text', content: 'Kept the changes.' }] },
    },
  ]);
}

const DIGEST_ADDED: CopilotWorkflowStepChange = {
  kind: CopilotWorkflowChangeEnum.ADDED,
  stepId: 'digest-5m',
  stepName: 'Digest step',
  stepType: StepTypeEnum.DIGEST,
};
const EMAIL_EDITED: CopilotWorkflowStepChange = {
  kind: CopilotWorkflowChangeEnum.EDITED,
  stepId: 'email_r7c',
  stepName: 'Email step',
  stepType: StepTypeEnum.EMAIL,
};

describe('readCopilotStepEvent', () => {
  it('reads a step with its change and drops what it cannot read', () => {
    expect(
      readCopilotStepEvent({ id: 'call_1', label: 'Added Digest step', change: DIGEST_ADDED, elapsedMs: 2400 })
    ).toEqual({ id: 'call_1', label: 'Added Digest step', change: DIGEST_ADDED, elapsedMs: 2400 });
    expect(
      readCopilotStepEvent({ id: 'call_1', label: 'Edited', change: { ...EMAIL_EDITED, kind: 'renamed' } })
    ).toEqual({ id: 'call_1', label: 'Edited', elapsedMs: 0 });
  });

  it('keeps the plan of a reasoning step and marks a failed one', () => {
    expect(readCopilotStepEvent({ id: 'a', label: 'Plan', detail: 'Batch first.', elapsedMs: 5 })).toEqual({
      id: 'a',
      label: 'Plan',
      detail: 'Batch first.',
      elapsedMs: 5,
    });
    expect(readCopilotStepEvent({ id: 'b', label: 'Adding a step', isError: true, elapsedMs: -3 })).toEqual({
      id: 'b',
      label: 'Adding a step',
      isError: true,
      elapsedMs: 0,
    });
  });

  it('skips data that is not a step', () => {
    expect(readCopilotStepEvent(null)).toBeUndefined();
    expect(readCopilotStepEvent({ label: 'No id' })).toBeUndefined();
    expect(readCopilotStepEvent({ id: 'a', label: '' })).toBeUndefined();
  });
});

describe('collectTurnSteps', () => {
  it('lists the steps across the replies of a turn, in order, and skips other data parts', () => {
    const replies = [
      assistantMessage('run_1', [
        stepPart({ id: 'a', label: 'Read workflow' }),
        { type: 'data', name: COPILOT_WORKFLOW_UPDATED_EVENT, data: { workflowId: 'wf_1' } },
      ]),
      assistantMessage('msg_1', [
        { type: 'text', text: 'Done.', state: 'done' },
        stepPart({ id: 'b', label: 'Added' }),
      ]),
    ];

    expect(collectTurnSteps(replies).map((step) => step.id)).toEqual(['a', 'b']);
  });

  it('keeps one row for a call the agent retried, with the later outcome in place', () => {
    const replies = [
      assistantMessage('run_1', [
        stepPart({ id: 'a', label: 'Adding a step', isError: true }),
        stepPart({ id: 'b', label: 'Read workflow' }),
        stepPart({ id: 'a', label: 'Added Digest step', change: DIGEST_ADDED }),
      ]),
    ];

    expect(collectTurnSteps(replies)).toEqual([
      { id: 'a', label: 'Added Digest step', change: DIGEST_ADDED, elapsedMs: 1000 },
      { id: 'b', label: 'Read workflow', elapsedMs: 1000 },
    ]);
  });
});

describe('collectChangeRows', () => {
  const step = (id: string, change: CopilotWorkflowStepChange): CopilotStepEventData => ({
    id,
    label: id,
    change,
    elapsedMs: 0,
  });

  it('keeps one row per step, in the order the turn first changed them', () => {
    const rows = collectChangeRows([
      step('1', DIGEST_ADDED),
      step('2', EMAIL_EDITED),
      step('3', { ...DIGEST_ADDED, kind: CopilotWorkflowChangeEnum.EDITED, stepName: 'Digest 5m' }),
      { id: '4', label: 'Read workflow', elapsedMs: 0 },
    ]);

    expect(rows).toEqual([{ ...DIGEST_ADDED, stepName: 'Digest 5m' }, EMAIL_EDITED]);
  });

  it('drops a step the turn added and removed again, and lets a removal replace an edit', () => {
    const rows = collectChangeRows([
      step('1', DIGEST_ADDED),
      step('2', EMAIL_EDITED),
      step('3', { ...DIGEST_ADDED, kind: CopilotWorkflowChangeEnum.REMOVED }),
      step('4', { ...EMAIL_EDITED, kind: CopilotWorkflowChangeEnum.REMOVED }),
    ]);

    expect(rows).toEqual([{ ...EMAIL_EDITED, kind: CopilotWorkflowChangeEnum.REMOVED }]);
  });

  it('reads a step removed and added back under its id as edited, not removed', () => {
    const rows = collectChangeRows([
      step('1', { ...EMAIL_EDITED, kind: CopilotWorkflowChangeEnum.REMOVED }),
      step('2', { ...EMAIL_EDITED, kind: CopilotWorkflowChangeEnum.ADDED }),
    ]);

    expect(rows).toEqual([EMAIL_EDITED]);
  });

  it('reads a step moved and edited as edited', () => {
    const moved = { ...EMAIL_EDITED, kind: CopilotWorkflowChangeEnum.MOVED };

    expect(collectChangeRows([step('1', moved), step('2', EMAIL_EDITED)])).toEqual([EMAIL_EDITED]);
    expect(collectChangeRows([step('1', moved), step('2', moved)])).toEqual([moved]);
  });
});

describe('getThoughtSeconds', () => {
  it('reads the end of the last step, rounded, and at least a second', () => {
    expect(getThoughtSeconds([])).toBeUndefined();
    expect(
      getThoughtSeconds([
        { id: 'a', label: 'a', elapsedMs: 5600 },
        { id: 'b', label: 'b', elapsedMs: 2100 },
      ])
    ).toBe(6);
    expect(getThoughtSeconds([{ id: 'a', label: 'a', elapsedMs: 120 }])).toBe(1);
  });
});

function workflowUpdatedPart(workflowId: string): AgentMessagePart {
  return { type: 'data', name: COPILOT_WORKFLOW_UPDATED_EVENT, data: { workflowId } };
}

describe('getReviewTurnSteps', () => {
  it('lists the steps of a stopped turn whose card lands after the next message', () => {
    const stoppedReply = { ...assistantMessage('run_1', [stepPart({ id: 'stopped', label: 'Added' })]), stopped: true };
    const messages = [
      userMessage('msg_1'),
      stoppedReply,
      userMessage('msg_2'),
      assistantMessage('run_2', [stepPart({ id: 'next', label: 'Read workflow' })]),
      reviewCard('card_late'),
      assistantMessage('msg_reply', [{ type: 'text', text: 'Done.', state: 'done' }]),
    ];

    expect(getReviewTurnSteps(messages, 'card_late').map((step) => step.id)).toContain('stopped');
  });

  it('keeps a turn that already has its own card out of the next review', () => {
    const messages = [
      userMessage('msg_1'),
      assistantMessage('run_1', [stepPart({ id: 'old', label: 'Old' })]),
      reviewCard('card_1', 'snap_1'),
      userMessage('msg_2'),
      assistantMessage('run_2', [stepPart({ id: 'new', label: 'New', change: EMAIL_EDITED })]),
      reviewCard('card_2', 'snap_2'),
    ];

    expect(getReviewTurnSteps(messages, 'card_2').map((step) => step.id)).toEqual(['new']);
  });
});

describe('getReviewWorkflowId', () => {
  it('reads the workflow the turn changed, the last one when it changed several', () => {
    const messages = [
      userMessage('msg_1'),
      assistantMessage('run_1', [workflowUpdatedPart('wf_1'), workflowUpdatedPart('wf_2')]),
      reviewCard('card_1'),
    ];

    expect(getReviewWorkflowId(messages, 'card_1')).toBe('wf_2');
    expect(getReviewWorkflowId([userMessage('msg_1'), reviewCard('card_1')], 'card_1')).toBeUndefined();
  });

  it('reads it from the card of a stopped turn, which carries the refresh the stop sends', () => {
    const stoppedReply = { ...assistantMessage('run_1', []), stopped: true };
    const lateCard = reviewCard('card_late');
    lateCard.parts.push(workflowUpdatedPart('wf_1'));

    expect(getReviewWorkflowId([userMessage('msg_1'), stoppedReply, userMessage('msg_2'), lateCard], 'card_late')).toBe(
      'wf_1'
    );
  });
});

describe('getCanvasChanges', () => {
  const firstTurn = [
    userMessage('msg_1'),
    assistantMessage('run_1', [
      workflowUpdatedPart('wf_1'),
      stepPart({ id: 'a', label: 'Added', change: DIGEST_ADDED }),
    ]),
    reviewCard('card_1'),
  ];
  const open = { isAnswering: false, workflowId: 'wf_1' };

  it('marks the steps of the open review', () => {
    expect(getCanvasChanges(firstTurn, open)).toEqual([DIGEST_ADDED]);
  });

  it('marks none once the review was answered, and keeps marking it after the user sent another message', () => {
    expect(getCanvasChanges([...firstTurn, noteCard('note_1')], open)).toEqual([]);
    expect(getCanvasChanges([...firstTurn, userMessage('msg_2')], open)).toEqual([DIGEST_ADDED]);
  });

  it('marks none for the review of another workflow, or off the workflow editor', () => {
    expect(getCanvasChanges(firstTurn, { isAnswering: false, workflowId: 'wf_other' })).toEqual([]);
    expect(getCanvasChanges(firstTurn, { isAnswering: false, workflowId: undefined })).toEqual([]);
  });

  it('marks the open review plus what the turn being answered changed so far, which adds to it', () => {
    const answering = [
      ...firstTurn,
      userMessage('msg_2'),
      assistantMessage('run_2', [stepPart({ id: 'b', label: 'Edited', change: EMAIL_EDITED })]),
    ];

    expect(getCanvasChanges(answering, { isAnswering: true, workflowId: 'wf_1' })).toEqual([
      DIGEST_ADDED,
      EMAIL_EDITED,
    ]);
  });

  // A turn that saves into an open review and ends without its own card: Discard reverts its changes too.
  it('counts a later turn that ended without a card, such as a stopped one', () => {
    const stopped = [
      ...firstTurn,
      userMessage('msg_2'),
      { ...assistantMessage('run_2', [stepPart({ id: 'b', label: 'Edited', change: EMAIL_EDITED })]), stopped: true },
    ];

    expect(getCanvasChanges(stopped, open)).toEqual([DIGEST_ADDED, EMAIL_EDITED]);
    expect(getReviewTurnSteps(stopped, 'card_1').map((step) => step.id)).toEqual(['a', 'b']);
  });

  it('counts an earlier turn whose card never came, and nothing before the last answered review', () => {
    const earlier = [
      userMessage('msg_0'),
      assistantMessage('run_0', [stepPart({ id: 'kept', label: 'Edited', change: EMAIL_EDITED })]),
      reviewCard('card_0'),
      noteCard('note_0'),
      userMessage('msg_1'),
      assistantMessage('run_1', [stepPart({ id: 'orphan', label: 'Edited', change: EMAIL_EDITED })]),
      ...firstTurn,
    ];

    expect(getReviewTurnSteps(earlier, 'card_1').map((step) => step.id)).toEqual(['orphan', 'a']);
  });

  it('marks every turn of a review that spans turns', () => {
    const twoTurns = [
      ...firstTurn,
      userMessage('msg_2'),
      assistantMessage('run_2', [stepPart({ id: 'b', label: 'Edited', change: EMAIL_EDITED })]),
      reviewCard('card_2'),
    ];

    expect(getCanvasChanges(twoTurns, open)).toEqual([DIGEST_ADDED, EMAIL_EDITED]);
    expect(getReviewTurnSteps(twoTurns, 'card_2').map((step) => step.id)).toEqual(['a', 'b']);
  });

  it('leaves out a later turn that changed another workflow, even one that ended with no card', () => {
    const otherWorkflowTurn = [
      userMessage('msg_2'),
      {
        ...assistantMessage('run_2', [
          workflowUpdatedPart('wf_2'),
          stepPart({ id: 'b', label: 'Edited', change: EMAIL_EDITED }),
        ]),
        stopped: true,
      },
    ];
    const messages = [...firstTurn, ...otherWorkflowTurn];

    expect(getReviewTurnSteps(messages, 'card_1').map((step) => step.id)).toEqual(['a']);
    expect(getCanvasChanges(messages, open)).toEqual([DIGEST_ADDED]);
  });

  it('marks nothing of an answering turn that changes another workflow', () => {
    const answering = [
      userMessage('msg_1'),
      assistantMessage('run_1', [
        workflowUpdatedPart('wf_other'),
        stepPart({ id: 'b', label: 'Edited', change: EMAIL_EDITED }),
      ]),
    ];

    expect(getCanvasChanges(answering, { isAnswering: true, workflowId: 'wf_1' })).toEqual([]);
  });
});

describe('openReviewReachesLoadedStart', () => {
  const turn = (index: number) => [
    userMessage(`msg_${index}`),
    assistantMessage(`run_${index}`, [stepPart({ id: `step_${index}`, label: 'Edited', change: EMAIL_EDITED })]),
  ];

  // A resumed chat holds only the newest page, so the open review's first turns may be on an older one.
  it('is true while the open review runs back to the oldest message loaded', () => {
    expect(openReviewReachesLoadedStart([...turn(1), reviewCard('card_1')])).toBe(true);
    expect(openReviewReachesLoadedStart([...turn(1), ...turn(2), reviewCard('card_2')])).toBe(true);
  });

  it('is false once an answered review bounds it, or with no open review', () => {
    const answered = [...turn(0), reviewCard('card_0'), noteCard('note_0')];

    expect(openReviewReachesLoadedStart([...answered, ...turn(1), reviewCard('card_1')])).toBe(false);
    expect(openReviewReachesLoadedStart(answered)).toBe(false);
    expect(openReviewReachesLoadedStart(turn(1))).toBe(false);
  });
});
