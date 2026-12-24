import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService } from '@novu/application-generic';
import { MessageEntity, MessageRepository, MessageTemplateEntity, SubscriberRepository } from '@novu/dal';
import { sanitizeMessageCta } from '@novu/shared';

import { UpdateMessageActionsCommand } from './update-message-actions.command';

@Injectable()
export class UpdateMessageActions {
  constructor(
    private messageRepository: MessageRepository,
    private subscriberRepository: SubscriberRepository,
    private analyticsService: AnalyticsService
  ) {}

  async execute(command: UpdateMessageActionsCommand): Promise<MessageEntity> {
    const foundMessage = await this.messageRepository.findOne(
      this.messageRepository.withContextKeysFilter(
        {
          _environmentId: command.environmentId,
          _id: command.messageId,
        },
        command.contextKeys
      )
    );
    if (!foundMessage) {
      throw new NotFoundException(`Message ${command.messageId} not found`);
    }

    const updatePayload: Partial<MessageTemplateEntity> = {};

    if (command.type) {
      updatePayload['cta.action.result.type'] = command.type;
    }

    if (command.status) {
      updatePayload['cta.action.status'] = command.status;
    }

    if (command.payload) {
      updatePayload['cta.action.result.payload'] = command.payload;
    }

    const subscriber = await this.subscriberRepository.findBySubscriberId(command.environmentId, command.subscriberId);

    if (!subscriber) {
      throw new BadRequestException(
        `Subscriber with the id: ${command.subscriberId} was not found for this environment. ` +
          `Make sure to create a subscriber before trying to modify it.`
      );
    }

    const modificationResponse = await this.messageRepository.update(
      this.messageRepository.withContextKeysFilter(
        {
          _environmentId: command.environmentId,
          _subscriberId: subscriber._id,
          _id: command.messageId,
        },
        command.contextKeys
      ),
      {
        $set: updatePayload,
      }
    );

    if (!modificationResponse.modified) {
      throw new BadRequestException(
        `Message with the id: ${command.messageId} was not found for this environment. ` +
          `Make sure to address correct message before trying to modify it.`
      );
    }

    this.analyticsService.track('Notification Action Clicked - [Notification Center]', command.organizationId, {
      _subscriber: subscriber._id,
      _organization: command.organizationId,
      _environment: command.environmentId,
    });

    const updatedMessage = (await this.messageRepository.findOne(
      this.messageRepository.withContextKeysFilter(
        {
          _environmentId: command.environmentId,
          _subscriberId: subscriber._id,
          _id: command.messageId,
        },
        command.contextKeys
      )
    )) as MessageEntity;

    updatedMessage.cta = sanitizeMessageCta(updatedMessage.cta);

    return updatedMessage;
  }
}
