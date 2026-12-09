import { Injectable, NotFoundException } from '@nestjs/common';
import { AgentRepository, ConversationParticipantTypeEnum, ConversationRepository } from '@novu/dal';
import { AgentConversationService } from '../../../conversation-runtime/conversation/agent-conversation.service';
import { AgentPlatformEnum } from '../../../shared/enums/agent-platform.enum';
import { type EventMapContext, mapNewestFirstEventActivities } from '../../activity-to-events';
import type { ListWebChatConversationEventsResponseDto } from '../../dtos/list-web-chat-conversation-events.dto';
import { withWebChatContextFilter } from '../../web-chat-context-query.util';
import { ListWebChatConversationEventsCommand } from './list-web-chat-conversation-events.command';

@Injectable()
export class ListWebChatConversationEvents {
  constructor(
    private readonly conversationRepository: ConversationRepository,
    private readonly conversationService: AgentConversationService,
    private readonly agentRepository: AgentRepository
  ) {}

  async execute(command: ListWebChatConversationEventsCommand): Promise<ListWebChatConversationEventsResponseDto> {
    const conversation = await this.conversationRepository.findOne(
      withWebChatContextFilter(
        this.conversationRepository,
        {
          identifier: command.conversationIdentifier,
          _environmentId: command.environmentId,
          _organizationId: command.organizationId,
        },
        command.contextKeys
      ),
      '*'
    );

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    const isParticipant = conversation.participants.some(
      (participant) =>
        participant.type === ConversationParticipantTypeEnum.SUBSCRIBER && participant.id === command.subscriberId
    );

    if (!isParticipant) {
      throw new NotFoundException('Conversation not found');
    }

    const isWebChatConversation = conversation.channels.some(
      (channel) => channel.platform === AgentPlatformEnum.WEB_CHAT
    );

    if (!isWebChatConversation) {
      throw new NotFoundException('Conversation not found');
    }

    const agent = await this.agentRepository.findOne(
      { _id: conversation._agentId, _environmentId: command.environmentId },
      ['identifier']
    );

    if (!agent) {
      throw new NotFoundException('Conversation not found');
    }

    const mapContext: EventMapContext = {
      conversationId: conversation._id,
      conversationIdentifier: conversation.identifier,
      agentIdentifier: agent.identifier,
    };

    const page = await this.conversationService.listForView({
      view: 'client_events',
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      conversationId: conversation._id,
      before: command.before,
      limit: command.limit,
    });

    // Read after the events: a rename that landed before any event on this page is then in the response, so the
    // client's lastSequence never moves past a rename it has not seen.
    const titled = await this.conversationRepository.findOne(
      { _id: conversation._id, _environmentId: command.environmentId, _organizationId: command.organizationId },
      ['title']
    );

    // Repo returns newest-first; mapper flips to chronological for the client.
    const events = mapNewestFirstEventActivities(page.data, mapContext);
    const oldestInPage = page.data[page.data.length - 1];

    return {
      events,
      olderCursor: page.hasMore && oldestInPage ? oldestInPage._id : null,
      conversation: { title: titled?.title ?? conversation.title },
    };
  }
}
