import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { buildMessageCountKey, InvalidateCacheService, WebSocketsQueueService } from '@novu/application-generic';
import { MessageRepository } from '@novu/dal';
import { WebSocketEventEnum } from '@novu/shared';

import { buildInboxRemovalJobs } from '../../../inbox/utils/inbox-removal-jobs';
import { RemoveMessageCommand } from './remove-message.command';

@Injectable()
export class RemoveMessage {
  constructor(
    private invalidateCache: InvalidateCacheService,
    private messageRepository: MessageRepository,
    private webSocketsQueueService: WebSocketsQueueService
  ) {}

  async execute(command: RemoveMessageCommand) {
    const message = await this.messageRepository.findMessageById({
      _environmentId: command.environmentId,
      _id: command.messageId,
    });
    if (!message) {
      throw new NotFoundException(`Message with id ${command.messageId} not found`);
    }

    if (!message.subscriber)
      throw new BadRequestException(`A subscriber was not found for message ${command.messageId}`);

    await this.invalidateCache.invalidateQuery({
      key: buildMessageCountKey().invalidate({
        subscriberId: message.subscriber.subscriberId,
        _environmentId: command.environmentId,
      }),
    });

    await this.messageRepository.delete({
      _environmentId: command.environmentId,
      _id: command.messageId,
    });

    void this.webSocketsQueueService.addBulk(buildInboxRemovalJobs(WebSocketEventEnum.DELETED, [message]));

    return {
      acknowledged: true,
      status: 'deleted',
    };
  }
}
