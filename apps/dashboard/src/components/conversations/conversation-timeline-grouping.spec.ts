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

  it('rebuilds a tool call line Hide hid from the tool name', () => {
    const toolCall = message({ type: 'tool_call', content: HIDDEN_VALUE, toolData: { toolName: 'issueRefund' } });

    expect(getTimelineLabel(toolCall)).toEqual(textLine`Called issueRefund`);
  });

  it('rebuilds MCP connection lines Hide hid from the server name and the status', () => {
    const request = message({
      type: 'mcp_connection_request',
      content: HIDDEN_VALUE,
      richContent: { mcpConnection: { displayName: 'Linear', authorizeUrl: HIDDEN_VALUE } },
    });
    const completed = message({
      type: 'mcp_connection_result',
      content: HIDDEN_VALUE,
      richContent: { mcpConnection: { status: 'connected' } },
    });
    const failed = message({
      type: 'mcp_connection_result',
      content: HIDDEN_VALUE,
      richContent: { mcpConnection: { status: 'failed', message: HIDDEN_VALUE } },
    });

    expect(getTimelineLabel(request)).toEqual(textLine`Connect Linear`);
    expect(getTimelineLabel(completed)).toEqual(textLine`Connection completed`);
    expect(getTimelineLabel(failed)).toEqual(textLine`Connection failed`);
  });

  it('rebuilds a custom event line Hide hid from the event name', () => {
    const custom = message({
      type: 'custom',
      content: HIDDEN_VALUE,
      richContent: { custom: { name: 'order_shipped', data: { carrier: HIDDEN_VALUE } } },
    });

    expect(getTimelineLabel(custom)).toEqual(textLine`order_shipped`);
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
    expect(getTimelineLabel(message({ type: 'tool_call', content: HIDDEN_VALUE }))).toEqual([{ type: 'hidden' }]);
    expect(getTimelineLabel(message({ type: 'custom', content: HIDDEN_VALUE }))).toEqual([{ type: 'hidden' }]);
  });
});

describe('groupActivitiesForTimeline', () => {
  it('hides the delivered HITL card message when a request row shares its platform message id', () => {
    const request: ConversationActivityDto = {
      ...message({ _id: 'req', identifier: 'act_req', type: 'human_interaction_request', content: 'Waiting' }),
    };

    expect(groupActivitiesForTimeline([request, message({})]).map((activity) => activity._id)).toEqual(['req']);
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
