import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { ConversationActivityDto } from '@/api/conversations';
import { getHitlOverviewState, getHitlTimelineLabel, isHitlTimelineActivity } from './conversation-hitl';
import { textLine } from './conversation-text-line';

describe('conversation-hitl', () => {
  const base: ConversationActivityDto = {
    _id: '1',
    identifier: 'act_1',
    _conversationId: 'conv',
    type: 'message',
    content: '',
    platform: 'slack',
    _integrationId: 'int',
    platformThreadId: 't',
    senderType: 'agent',
    senderId: 'agent-1',
    _environmentId: 'env',
    _organizationId: 'org',
    createdAt: '2026-09-21T12:00:00.000Z',
  };

  it('labels a tool approval decision with the actor', () => {
    expect(
      getHitlTimelineLabel({
        ...base,
        type: 'tool_approval_decision',
        senderType: 'subscriber',
        senderId: 'sub-1',
        senderName: 'Ada',
        toolData: { approvalId: 'apr_1', approved: true, toolName: 'issueRefund' },
      })
    ).toEqual(textLine`Approved issueRefund · Ada`);
  });

  it('labels an answered HITL response with freeform text', () => {
    expect(
      getHitlTimelineLabel({
        ...base,
        type: 'human_interaction_response',
        senderType: 'subscriber',
        senderId: 'sub-1',
        senderName: 'Ada',
        richContent: {
          humanInteraction: { kind: 'ask', title: 'Which env?', status: 'answered', text: 'staging' },
        },
      })
    ).toEqual(textLine`Answered by Ada: staging`);
  });

  it('marks the actor and the answer Hide hid', () => {
    expect(
      getHitlTimelineLabel({
        ...base,
        type: 'human_interaction_response',
        senderType: 'subscriber',
        senderId: 'sub-1',
        senderName: HIDDEN_VALUE,
        richContent: {
          humanInteraction: { kind: 'ask', title: HIDDEN_VALUE, status: 'answered', text: HIDDEN_VALUE },
        },
      })
    ).toEqual([
      { type: 'text', text: 'Answered by ' },
      { type: 'hidden' },
      { type: 'text', text: ': ' },
      { type: 'hidden' },
    ]);
  });

  it('summarizes a pending tool approval in the info section', () => {
    const pending = {
      ...base,
      type: 'tool_approval_request' as const,
      toolData: { approvalId: 'apr_1', toolName: 'issueRefund' },
    };

    expect(getHitlOverviewState([pending])).toEqual({
      title: textLine`Tool approval: issueRefund`,
      detail: textLine`Waiting for a human response`,
      isPending: true,
    });
  });

  it('keeps the subject and the outcome distinct once a card is settled', () => {
    const request = {
      ...base,
      type: 'human_interaction_request' as const,
      richContent: { humanInteraction: { interactionIdentifier: 'hitl_1', kind: 'ask', title: 'Which env?' } },
    };
    const response = {
      ...base,
      type: 'human_interaction_response' as const,
      senderType: 'subscriber' as const,
      senderId: 'sub-1',
      senderName: 'Ada',
      richContent: {
        humanInteraction: {
          interactionIdentifier: 'hitl_1',
          kind: 'ask',
          title: 'Which env?',
          status: 'answered',
          text: 'staging',
        },
      },
    };

    expect(getHitlOverviewState([request, response])).toEqual({
      title: textLine`Which env?`,
      detail: textLine`Answered by Ada`,
      isPending: false,
    });
  });

  it('does not claim a pending approval when later activity pages are missing', () => {
    const pending = {
      ...base,
      type: 'tool_approval_request' as const,
      toolData: { approvalId: 'apr_1', toolName: 'issueRefund' },
    };

    expect(getHitlOverviewState([pending], { hasCompleteHistory: false })).toEqual({
      title: textLine`Tool approval: issueRefund`,
      detail: textLine`Latest human-in-the-loop activity`,
      isPending: false,
    });
  });

  it('treats tool and HITL rows as hitl timeline activities', () => {
    expect(isHitlTimelineActivity({ ...base, type: 'tool_approval_request' })).toBe(true);
    expect(isHitlTimelineActivity({ ...base, type: 'human_interaction_request' })).toBe(true);
    expect(isHitlTimelineActivity({ ...base, type: 'message' })).toBe(false);
  });
});
