import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { ConversationActivityDto } from '@/api/conversations';
import { textLine } from './conversation-text-line';
import { getTimelineLabel, groupActivitiesForTimeline } from './conversation-timeline-grouping';

const message = (overrides: Partial<ConversationActivityDto>): ConversationActivityDto => ({
  _id: 'msg',
  identifier: 'act_msg',
  _conversationId: 'conv',
  type: 'message',
  content: 'card',
  platform: 'slack',
  _integrationId: 'int',
  platformThreadId: 't',
  senderType: 'agent',
  senderId: 'agent-1',
  platformMessageId: 'msg-1',
  _environmentId: 'env',
  _organizationId: 'org',
  createdAt: '2026-09-21T12:00:00.000Z',
  ...overrides,
});

describe('getTimelineLabel', () => {
  it('reads the content, and prefixes a card update', () => {
    expect(getTimelineLabel(message({ type: 'signal', content: 'Triggered workflow: wine_report' }))).toEqual(
      textLine`Triggered workflow: wine_report`
    );
    expect(getTimelineLabel(message({ type: 'edit', content: 'Refund approved' }))).toEqual(
      textLine`Card updated: Refund approved`
    );
  });

  it('marks content Hide hid where Novu did not write the line', () => {
    expect(getTimelineLabel(message({ type: 'edit', content: HIDDEN_VALUE }))).toEqual([
      { type: 'text', text: 'Card updated: ' },
      { type: 'hidden' },
    ]);
    expect(getTimelineLabel(message({ type: 'signal', content: HIDDEN_VALUE }))).toEqual([{ type: 'hidden' }]);
  });

  it('keeps content that only contains bullets as text', () => {
    expect(getTimelineLabel(message({ type: 'edit', content: 'Card ••••••••1234 charged' }))).toEqual(
      textLine`Card updated: Card ••••••••1234 charged`
    );
  });

  it('rebuilds a failed MCP connection line Hide hid, which holds the error', () => {
    const failed = message({
      type: 'mcp_connection_result',
      content: HIDDEN_VALUE,
      richContent: { mcpConnection: { status: 'failed', message: HIDDEN_VALUE } },
    });

    expect(getTimelineLabel(failed)).toEqual(textLine`Connection failed`);
  });

  it('names a workflow reply Hide hid by the subscriber ID', () => {
    const reply = message({
      type: 'signal',
      content: HIDDEN_VALUE,
      signalData: { type: 'workflow_origin', payload: { subscriberId: 'sub-1', workflowIdentifier: 'wine_report' } },
    });

    expect(getTimelineLabel(reply)).toEqual(textLine`sub-1 replied to the message from wine_report`);
  });

  it('marks the hidden content when the line has nothing visible to rebuild it from', () => {
    expect(getTimelineLabel(message({ type: 'mcp_connection_result', content: HIDDEN_VALUE }))).toEqual([
      { type: 'hidden' },
    ]);
    // The API leaves a completed connection's line visible; were it hidden anyway, it isn't called failed.
    const completed = message({
      type: 'mcp_connection_result',
      content: HIDDEN_VALUE,
      richContent: { mcpConnection: { status: 'connected' } },
    });

    expect(getTimelineLabel(completed)).toEqual([{ type: 'hidden' }]);
  });
});

describe('groupActivitiesForTimeline', () => {
  it('hides the delivered HITL card message when a request row shares its platform message id', () => {
    const request: ConversationActivityDto = {
      ...message({ _id: 'req', identifier: 'act_req', type: 'human_interaction_request', content: 'Waiting' }),
    };

    expect(groupActivitiesForTimeline([request, message({})]).map((activity) => activity._id)).toEqual(['req']);
  });

  it('keeps every agent message when Hide hid the message IDs', () => {
    const request = message({
      _id: 'req',
      type: 'human_interaction_request',
      platform: 'whatsapp',
      platformMessageId: HIDDEN_VALUE,
    });
    const reply = message({ _id: 'reply', platform: 'whatsapp', platformMessageId: HIDDEN_VALUE });

    expect(groupActivitiesForTimeline([request, reply]).map((activity) => activity._id)).toEqual(['req', 'reply']);
  });

  it('keeps tool approval request and decision rows', () => {
    const request = message({
      _id: 'req',
      type: 'tool_approval_request',
      content: 'Approval required: issueRefund',
      platformMessageId: 'msg-2',
    });
    const decision = message({
      _id: 'dec',
      type: 'tool_approval_decision',
      senderType: 'subscriber',
      senderId: 'sub-1',
      content: 'Approved issueRefund',
      platformMessageId: undefined,
    });

    expect(groupActivitiesForTimeline([request, decision]).map((activity) => activity._id)).toEqual(['req', 'dec']);
  });
});
