import { Injectable, NotFoundException } from '@nestjs/common';

import { buildMessageCountKey, InvalidateCacheService, WebSocketsQueueService } from '@novu/application-generic';
import { EnforceEnvId, MessageEntity, MessageRepository } from '@novu/dal';
import { ChannelTypeEnum, WebSocketEventEnum } from '@novu/shared';
import { chunk } from 'es-toolkit';

import { buildInboxRemovalJobs } from '../../../inbox/utils/inbox-removal-jobs';
import { RemoveMessagesByTransactionIdCommand } from './remove-messages-by-transactionId.command';

const SOCKET_JOBS_BATCH_SIZE = 100;

@Injectable()
export class RemoveMessagesByTransactionId {
  constructor(
    private messageRepository: MessageRepository,
    private invalidateCache: InvalidateCacheService,
    private webSocketsQueueService: WebSocketsQueueService
  ) {}

  async execute(command: RemoveMessagesByTransactionIdCommand) {
    const messages = await this.messageRepository.findMessagesByTransactionId({
      transactionId: [command.transactionId],
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      ...(command.channel && { channel: command.channel }),
    });

    if (messages.length === 0) {
      throw new NotFoundException('Invalid transactionId or channel');
    }

    for (const message of messages) {
      const subscriberId = message.subscriber?.subscriberId;
      if (subscriberId) {
        await this.invalidateCache.invalidateQuery({
          key: buildMessageCountKey().invalidate({
            subscriberId,
            _environmentId: command.environmentId,
          }),
        });
      }
    }

    const deleteQuery: Partial<MessageEntity> & EnforceEnvId = {
      transactionId: command.transactionId,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
    };

    if (command.channel) {
      deleteQuery.channel = command.channel;
    }

    await this.messageRepository.delete(deleteQuery);

    if (!command.channel || command.channel === ChannelTypeEnum.IN_APP) {
      void this.updateOpenInboxes(messages);
    }
  }

  /** A broadcast can reach thousands of Inboxes, so the jobs go out in batches after the response. */
  private async updateOpenInboxes(deletedMessages: MessageEntity[]): Promise<void> {
    const jobs = buildInboxRemovalJobs(WebSocketEventEnum.DELETED, deletedMessages);

    for (const batch of chunk(jobs, SOCKET_JOBS_BATCH_SIZE)) {
      await this.webSocketsQueueService.addBulk(batch);
    }
  }
}
