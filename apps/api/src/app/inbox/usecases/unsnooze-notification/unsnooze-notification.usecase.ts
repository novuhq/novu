import { BadRequestException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import {
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  DeferReasonEnum,
  DetailEnum,
  EventBridgeSchedulerService,
  FilterRunIfDone,
  PinoLogger,
} from '@novu/application-generic';
import { ChannelTypeEnum, JobEntity, JobRepository, JobStatusEnum, MessageRepository } from '@novu/dal';
import { ExecutionDetailsSourceEnum, ExecutionDetailsStatusEnum } from '@novu/shared';
import { GetSubscriber } from '../../../subscribers/usecases/get-subscriber';
import { InboxNotificationDto } from '../../dtos/inbox-notification.dto';
import { MarkNotificationAsCommand } from '../mark-notification-as/mark-notification-as.command';
import { MarkNotificationAs } from '../mark-notification-as/mark-notification-as.usecase';
import { UnsnoozeNotificationCommand } from './unsnooze-notification.command';

@Injectable()
export class UnsnoozeNotification {
  constructor(
    private readonly logger: PinoLogger,
    private messageRepository: MessageRepository,
    private jobRepository: JobRepository,
    private markNotificationAs: MarkNotificationAs,
    private createExecutionDetails: CreateExecutionDetails,
    private getSubscriber: GetSubscriber,
    private schedulerService: EventBridgeSchedulerService,
    private filterRunIfDone: FilterRunIfDone
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: UnsnoozeNotificationCommand): Promise<InboxNotificationDto> {
    const subscriber = await this.getSubscriber.execute({
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      subscriberId: command.subscriberId,
    });
    if (!subscriber) {
      throw new BadRequestException(`Subscriber with id: ${command.subscriberId} is not found.`);
    }

    const snoozedNotification = await this.messageRepository.findOne({
      _id: command.notificationId,
      _environmentId: command.environmentId,
      _subscriberId: subscriber._id,
      channel: ChannelTypeEnum.IN_APP,
      snoozedUntil: { $exists: true, $ne: null },
      contextKeys: command.contextKeys,
    });

    if (!snoozedNotification) {
      throw new NotFoundException(
        `Could not find a snoozed notification with id '${command.notificationId}'. ` +
          'The notification may not exist or may not be in a snoozed state.'
      );
    }

    try {
      return this.unsnoozeNotification(command, snoozedNotification._notificationId);
    } catch (error) {
      this.logger.error({ err: error }, `Failed to unsnooze notification: ${command.notificationId}`);
      throw new InternalServerErrorException(`Failed to unsnooze notification: ${error.message}`);
    }
  }

  private async unsnoozeNotification(
    command: UnsnoozeNotificationCommand,
    notificationId: string
  ): Promise<InboxNotificationDto> {
    let scheduledJob: JobEntity | null = null;
    let unsnoozedNotification!: InboxNotificationDto;

    await this.messageRepository.withTransaction(async () => {
      scheduledJob = await this.jobRepository.findOneAndDelete({
        _notificationId: notificationId,
        _environmentId: command.environmentId,
        delay: { $exists: true },
        // PENDING kept for unsnooze jobs created before the switch to DELAYED
        status: { $in: [JobStatusEnum.DELAYED, JobStatusEnum.PENDING] },
        'payload.unsnooze': true,
      });

      unsnoozedNotification = await this.markNotificationAs.execute(
        MarkNotificationAsCommand.create({
          environmentId: command.environmentId,
          organizationId: command.organizationId,
          subscriberId: command.subscriberId,
          notificationId: command.notificationId,
          snoozedUntil: null,
          contextKeys: command.contextKeys,
        })
      );
    });

    if (scheduledJob) {
      this.deleteSnoozeSchedule(scheduledJob);

      // fire and forget
      this.createExecutionDetails
        .execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(scheduledJob),
            detail: DetailEnum.MESSAGE_UNSNOOZED,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.SUCCESS,
            isTest: false,
            isRetry: false,
          })
        )
        .catch((error) => {
          this.logger.error({ err: error }, 'Failed to create execution details');
        });

      // The unsnooze job is deleted, so no worker completes it and asks to filter the run. Never fails the unsnooze.
      await this.filterRunIfDone.execute({
        notificationId,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      });
    } else {
      this.logger.error(
        `Could not find a scheduled job for snoozed notification '${notificationId}'. ` +
          'The notification may have already been unsnoozed or the scheduled job was deleted.'
      );
    }

    return unsnoozedNotification;
  }

  /**
   * Snooze is the one defer reason whose schedule is worth removing: the job
   * document has just been deleted, so a later fire would find nothing and
   * churn through SQS redeliveries until the redrive policy gives up. Every
   * other reason relies on the fire happening and `RunJob` deciding it is a
   * no-op. Best effort by design - the unsnooze has already been committed and
   * a leftover schedule is only noise, never a correctness problem.
   */
  private deleteSnoozeSchedule(job: JobEntity): void {
    this.schedulerService
      .deleteSchedule({
        deferReason: DeferReasonEnum.SNOOZE,
        organizationId: job._organizationId,
        scheduleId: job._id,
      })
      .catch((error) => {
        this.logger.warn({ err: error, jobId: job._id }, 'Failed to delete the snooze schedule');
      });
  }
}
