import { AgentRepository, ConversationParticipantTypeEnum, ConversationRepository } from '@novu/dal';
import { expect } from 'chai';
import sinon from 'sinon';
import { AgentConversationService } from '../../../conversation-runtime/conversation/agent-conversation.service';
import { AgentPlatformEnum } from '../../../shared/enums/agent-platform.enum';
import { ListWebChatConversationEventsCommand } from './list-web-chat-conversation-events.command';
import { ListWebChatConversationEvents } from './list-web-chat-conversation-events.usecase';

describe('ListWebChatConversationEvents', () => {
  const command = {
    environmentId: 'env-1',
    organizationId: 'org-1',
    subscriberId: 'sub-1',
    conversationIdentifier: 'conv-identifier',
    limit: 50,
  } as ListWebChatConversationEventsCommand;

  const conversation = {
    _id: 'conv-1',
    _agentId: 'agent-1',
    identifier: 'conv-identifier',
    title: 'Please help me build an onboarding flow',
    participants: [{ type: ConversationParticipantTypeEnum.SUBSCRIBER, id: 'sub-1' }],
    channels: [{ platform: AgentPlatformEnum.WEB_CHAT }],
  };

  it('returns the title read after the events, so a rename during the load is not lost', async () => {
    const findOne = sinon.stub();
    findOne.onFirstCall().resolves(conversation);
    findOne.onSecondCall().resolves({ _id: 'conv-1', title: 'Onboarding flow' });
    const listForView = sinon.stub().resolves({ data: [], hasMore: false });
    const usecase = new ListWebChatConversationEvents(
      { findOne, buildContextExactMatchQuery: () => ({}) } as unknown as ConversationRepository,
      { listForView } as unknown as AgentConversationService,
      { findOne: sinon.stub().resolves({ identifier: 'novu-copilot' }) } as unknown as AgentRepository
    );

    const response = await usecase.execute(command);

    expect(response.conversation).to.deep.equal({ title: 'Onboarding flow' });
    expect(findOne.secondCall.calledAfter(listForView.firstCall)).to.equal(true);
    expect(findOne.secondCall.args).to.deep.equal([
      { _id: 'conv-1', _environmentId: 'env-1', _organizationId: 'org-1' },
      ['title'],
    ]);
  });
});
