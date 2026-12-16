import { expect } from 'chai';
import sinon from 'sinon';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { OutboundGateway } from './outbound.gateway';
import { OutboundDeliveryInfo } from './outbound-delivery-info.service';

describe('OutboundGateway connect card', () => {
  const card = {
    type: 'card' as const,
    title: 'Connect Linear',
    children: [
      {
        type: 'actions' as const,
        children: [{ type: 'link-button' as const, label: 'Connect', url: 'https://linear.app/oauth?state=abc' }],
      },
    ],
  };
  const mcpConnection = { actionId: 'tool-use-id', mcpId: 'linear', displayName: 'Linear' };
  const target = {
    agentId: 'agent-id',
    integrationIdentifier: 'slack-main',
    platform: AgentPlatformEnum.SLACK,
    platformThreadId: 'C1:123.456',
  };
  const persist = {
    conversationId: 'conversation-id',
    channel: { platform: AgentPlatformEnum.SLACK, _integrationId: 'integration-id', platformThreadId: 'C1:123.456' },
    agentIdentifier: 'agent-identifier',
    environmentId: 'environment-id',
    organizationId: 'organization-id',
  };

  function makeGateway() {
    const conversation = {
      persistAgentMessage: sinon.stub().resolves({ activity: { _id: 'activity-id' }, created: true }),
      setAgentMessagePlatformMessageId: sinon.stub().resolves(undefined),
    };
    const gateway = new OutboundGateway(
      {} as never,
      conversation as never,
      {} as never,
      {} as never,
      {} as never,
      new OutboundDeliveryInfo(),
      { setContext: sinon.stub(), warn: sinon.stub(), error: sinon.stub() } as never
    );
    sinon.stub(gateway as never, 'sendToConversation').resolves({ messageId: 'm1', platformThreadId: 'C1:123.456' });

    return { gateway, conversation };
  }

  it('stores the MCP connection a card asks for next to the card', async () => {
    const { gateway, conversation } = makeGateway();

    await gateway.deliver(target, { card }, { ...persist, mcpConnection });

    expect(conversation.persistAgentMessage.firstCall.args[0].richContent).to.deep.equal({ card, mcpConnection });
  });

  it('stores it too for a reply with its own activity identifier, which is stored before it is posted', async () => {
    const { gateway, conversation } = makeGateway();

    await gateway.deliver(target, { card }, { ...persist, activityIdentifier: 'act-1', mcpConnection });

    expect(conversation.persistAgentMessage.firstCall.args[0]).to.deep.include({
      identifier: 'act-1',
      richContent: { card, mcpConnection },
    });
  });

  it('stores any other card as it is', async () => {
    const { gateway, conversation } = makeGateway();

    await gateway.deliver(target, { card }, persist);

    expect(conversation.persistAgentMessage.firstCall.args[0].richContent).to.deep.equal({ card });
  });
});
