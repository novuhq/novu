import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { WebSocketsQueueService } from '@novu/application-generic';
import { MessageRepository } from '@novu/dal';
import { WebSocketEventEnum } from '@novu/shared';

import { GetSubscriber } from '../../../subscribers/usecases/get-subscriber';
import { InboxNotificationDto } from '../../dtos/inbox-notification.dto';
import { buildInboxJobs, getStatusChanges } from '../../utils/inbox-jobs';
import { mapToDto } from '../../utils/notification-mapper';
import { MarkManyNotificationsAsCommand } from '../mark-many-notifications-as/mark-many-notifications-as.command';
import { MarkManyNotificationsAs } from '../mark-many-notifications-as/mark-many-notifications-as.usecase';
import { MarkNotificationAsCommand } from './mark-notification-as.command';

@Injectable()
export class MarkNotificationAs {
  constructor(
    private markManyNotificationsAs: MarkManyNotificationsAs,
    private getSubscriber: GetSubscriber,
    private messageRepository: MessageRepository,
    private webSocketsQueueService: WebSocketsQueueService
  ) {}

  async execute(command: MarkNotificationAsCommand): Promise<InboxNotificationDto> {
    const subscriber = await this.getSubscriber.execute({
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      subscriberId: command.subscriberId,
    });
    if (!subscriber) {
      throw new BadRequestException(`Subscriber with id: ${command.subscriberId} is not found.`);
    }

    const message = await this.messageRepository.findOneForInbox({
      _environmentId: command.environmentId,
      _subscriberId: subscriber._id,
      _id: command.notificationId,
      contextKeys: command.contextKeys,
    });
    if (!message) {
      throw new NotFoundException(`Notification with id: ${command.notificationId} is not found.`);
    }

    await this.markManyNotificationsAs.execute(
      MarkManyNotificationsAsCommand.create({
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        subscriberId: command.subscriberId,
        ids: [command.notificationId],
        read: command.read,
        archived: command.archived,
        snoozedUntil: command.snoozedUntil,
        contextKeys: command.contextKeys,
      })
    );

    const updatedMessage = await this.messageRepository.findOneForInbox({
      _environmentId: command.environmentId,
      _subscriberId: subscriber._id,
      _id: command.notificationId,
      contextKeys: command.contextKeys,
    });
    if (!updatedMessage) {
      throw new NotFoundException(`Notification with id: ${command.notificationId} could not be found after update.`);
    }

    const notification = mapToDto(updatedMessage);
    const changes = getStatusChanges(mapToDto(message), notification);
    void this.webSocketsQueueService.addBulk(
      command.archived
        ? buildInboxJobs(WebSocketEventEnum.ARCHIVED, [updatedMessage])
        : buildInboxJobs(WebSocketEventEnum.UPDATED, [updatedMessage], { changes, notification })
    );

    return notification;
  }
}
