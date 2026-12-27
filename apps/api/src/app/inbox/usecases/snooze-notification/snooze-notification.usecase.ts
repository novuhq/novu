import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  AnalyticsService,
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  computeExpireAt,
  DeferReasonEnum,
  DetailEnum,
  FeatureFlagsService,
  getEffectiveJobPayload,
  PinoLogger,
  RunFinalizer,
  StandardQueueService,
  StepRunV2Writer,
  toLeanStep,
} from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  EnvironmentRepository,
  JobEntity,
  JobRepository,
  MessageEntity,
  MessageRepository,
  NotificationRepository,
  NotificationStepEntity,
  NotificationTemplateEntity,
  NotificationTemplateRepository,
  OrganizationEntity,
} from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ChannelTypeEnum,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsNumber,
  JobStatusEnum,
  StepTypeEnum,
} from '@novu/shared';
import { v4 as uuidv4 } from 'uuid';
import { GetSubscriber } from '../../../subscribers/usecases/get-subscriber';
import { InboxNotificationDto } from '../../dtos/inbox-notification.dto';
import { AnalyticsEventsEnum } from '../../utils';
import { MarkNotificationAsCommand } from '../mark-notification-as/mark-notification-as.command';
import { MarkNotificationAs } from '../mark-notification-as/mark-notification-as.usecase';
import { SnoozeNotificationCommand } from './snooze-notification.command';

@Injectable()
export class SnoozeNotification {
  private readonly RETRY_ATTEMPTS = 3;

  constructor(
    private readonly logger: PinoLogger,
    private messageRepository: MessageRepository,
    private jobRepository: JobRepository,
    private notificationRepository: NotificationRepository,
    private standardQueueService: StandardQueueService,
    private organizationRepository: CommunityOrganizationRepository,
    private createExecutionDetails: CreateExecutionDetails,
    private markNotificationAs: MarkNotificationAs,
    private analyticsService: AnalyticsService,
    private getSubscriber: GetSubscriber,
    private stepRunV2Writer: StepRunV2Writer,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private environmentRepository: EnvironmentRepository,
    private featureFlagsService: FeatureFlagsService,
    private runFinalizer: RunFinalizer
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Under IS_JOB_EXPIRY_ENABLED the unsnooze job is dated on its own, from when it fires: its run's other jobs
   * are over and may expire long before that.
   */
  private async getUnsnoozeJobExpiry(
    { _organizationId, _environmentId }: Pick<JobEntity, '_organizationId' | '_environmentId'>,
    snoozeUntil: Date
  ): Promise<{ expireAt?: string }> {
    const isJobExpiryEnabled = await this.runFinalizer.isEnabled({
      organizationId: _organizationId,
      environmentId: _environmentId,
    });

    return isJobExpiryEnabled ? { expireAt: computeExpireAt(snoozeUntil.getTime()).toISOString() } : {};
  }

  public async execute(command: SnoozeNotificationCommand): Promise<InboxNotificationDto> {
    const snoozeDurationMs = this.calculateDelayInMs(command.snoozeUntil);
    await this.validateSnoozeDuration(command, snoozeDurationMs);
    const notification = await this.findNotification(command);
    const isFinishedJobReadsDisabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_FINISHED_JOB_READS_DISABLED,
      defaultValue: false,
      organization: { _id: command.organizationId },
      environment: { _id: command.environmentId },
    });

    try {
      let scheduledJob = {} as JobEntity;
      let snoozedNotification = {} as InboxNotificationDto;

      await this.messageRepository.withTransaction(async () => {
        scheduledJob = isFinishedJobReadsDisabled
          ? await this.createScheduledUnsnoozeJobFromMessage(
              notification,
              command.subscriberId,
              snoozeDurationMs,
              command.snoozeUntil
            )
          : await this.createScheduledUnsnoozeJob(notification, snoozeDurationMs, command.snoozeUntil);
        snoozedNotification = await this.markNotificationAsSnoozed(command);
      });
      this.stepRunV2Writer.write(scheduledJob);

      /*
       * Enqueueing has to stay outside the transaction: it is an external call,
       * and once the snooze outlives the 900s SQS delay cap - which any snooze
       * measured in hours does - it becomes a CreateSchedule round trip to
       * EventBridge. Inside the transaction that held the Mongo session, and its
       * locks, open for the length of an AWS call, and an abort after the call
       * had succeeded would leave a schedule behind with no job left to wake.
       */
      await this.enqueueJob(scheduledJob, snoozeDurationMs);

      // fire and forget
      this.createExecutionDetails
        .execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(scheduledJob),
            detail: DetailEnum.MESSAGE_SNOOZED,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.PENDING,
            isTest: false,
            isRetry: false,
          })
        )
        .catch((error) => {
          this.logger.error({ err: error }, 'Failed to create execution details');
        });

      this.analyticsService.mixpanelTrack(AnalyticsEventsEnum.SNOOZE_NOTIFICATION, '', {
        _organization: command.organizationId,
        _notification: command.notificationId,
        _subscriber: notification._subscriberId,
        snoozeUntil: command.snoozeUntil,
      });

      return snoozedNotification;
    } catch (error) {
      this.logger.error({ error }, 'Failed to snooze notification');
      throw new InternalServerErrorException(`Failed to snooze notification: ${error.message}`);
    }
  }

  public async enqueueJob(job: JobEntity, delay: number) {
    await this.standardQueueService.add({
      name: job._id,
      data: {
        _environmentId: job._environmentId,
        _id: job._id,
        _organizationId: job._organizationId,
        _userId: job._userId,
      },
      groupId: job._organizationId,
      options: { delay, attempts: this.RETRY_ATTEMPTS, backoff: { type: 'exponential', delay: 5000 } },
      deferReason: DeferReasonEnum.SNOOZE,
    });
  }

  private async validateSnoozeDuration(command: SnoozeNotificationCommand, snoozeDurationMs: number) {
    const organization = await this.getOrganization(command.organizationId);

    const tierLimitMs = getFeatureForTierAsNumber(
      FeatureNameEnum.PLATFORM_MAX_SNOOZE_DURATION,
      organization?.apiServiceLevel || ApiServiceLevelEnum.FREE,
      true
    );

    if (snoozeDurationMs > tierLimitMs) {
      throw new HttpException(
        {
          message: 'Snooze Duration Limit Exceeded',
          reason:
            'The snooze duration you selected exceeds your current plan limit. ' +
            'Please upgrade your plan for extended snooze durations.',
        },
        HttpStatus.PAYMENT_REQUIRED
      );
    }
  }

  private calculateDelayInMs(snoozeUntil: Date): number {
    return snoozeUntil.getTime() - Date.now();
  }

  private async getOrganization(organizationId: string): Promise<OrganizationEntity> {
    const organization = await this.organizationRepository.findOne({
      _id: organizationId,
    });

    if (!organization) {
      throw new NotFoundException(`Organization id: '${organizationId}' not found`);
    }

    return organization;
  }

  private async findNotification(command: SnoozeNotificationCommand): Promise<MessageEntity> {
    const subscriber = await this.getSubscriber.execute({
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      subscriberId: command.subscriberId,
    });
    if (!subscriber) {
      throw new BadRequestException(`Subscriber with id: ${command.subscriberId} is not found.`);
    }

    const message = await this.messageRepository.findOne({
      _environmentId: command.environmentId,
      _subscriberId: subscriber._id,
      channel: ChannelTypeEnum.IN_APP,
      _id: command.notificationId,
      contextKeys: command.contextKeys,
    });

    if (!message) {
      throw new NotFoundException(`Notification id: '${command.notificationId}' not found`);
    }

    return message;
  }

  private async createScheduledUnsnoozeJob(
    notification: MessageEntity,
    delay: number,
    snoozeUntil: Date
  ): Promise<JobEntity> {
    const originalJob = await this.jobRepository.findOne({
      _id: notification._jobId,
      _environmentId: notification._environmentId,
    });

    if (!originalJob) {
      throw new InternalServerErrorException(`Job id: '${notification._jobId}' not found`);
    }

    // The unsnooze job diverges from its notification (it carries the
    // `unsnooze` flag), so under the all-or-nothing payload model it must store
    // a complete payload copy. When the original job doesn't carry one
    // (payload-dedup), resolve it from the parent notification first.
    const parentNotification =
      originalJob.payload == null
        ? await this.notificationRepository.findOne(
            { _id: originalJob._notificationId, _environmentId: originalJob._environmentId },
            'payload'
          )
        : null;
    const basePayload = getEffectiveJobPayload(originalJob, parentNotification) ?? {};

    // A copied `expireAt` would let Mongo delete the unsnooze job before it fires. It gets a date of its own below.
    const { expireAt: _expireAt, ...originalJobData } = originalJob;

    const newJobData = {
      ...originalJobData,
      ...(await this.getUnsnoozeJobExpiry(originalJob, snoozeUntil)),
      transactionId: uuidv4(),
      /*
       * DELAYED (not PENDING): this job is enqueued directly below with a
       * delay, bypassing AddJob. RunJob's atomic claim only accepts
       * QUEUED/DELAYED, so a PENDING unsnooze job would be unclaimable and
       * the unsnooze delivery silently dropped.
       */
      status: JobStatusEnum.DELAYED,
      delay,
      waitUntil: snoozeUntil.toISOString(),
      createdAt: Date.now().toString(),
      _id: JobRepository.createObjectId(),
      _parentId: null,
      payload: {
        ...basePayload,
        unsnooze: true,
      },
    };

    return this.jobRepository.create(newJobData);
  }

  /**
   * Builds the unsnooze job from the in-app message, its notification and its workflow, without reading the
   * job that sent the message: that job may be gone once finished jobs expire. Every field is set explicitly,
   * so nothing of another document (an `expireAt`, a status, a parent) can leak into the new job.
   */
  private async createScheduledUnsnoozeJobFromMessage(
    message: MessageEntity,
    subscriberId: string,
    delay: number,
    snoozeUntil: Date
  ): Promise<JobEntity> {
    const environmentId = message._environmentId;

    const [parentNotification, workflow] = await Promise.all([
      this.notificationRepository.findOne(
        { _id: message._notificationId, _environmentId: environmentId },
        'payload contextKeys'
      ),
      this.notificationTemplateRepository.findOne(
        { _id: message._templateId, _environmentId: environmentId },
        'steps _creatorId'
      ),
    ]);

    if (!parentNotification) {
      throw new InternalServerErrorException(`Workflow run id: '${message._notificationId}' not found`);
    }

    const userId = workflow?._creatorId ?? (await this.getEnvironmentApiKeyUserId(message));

    if (!userId) {
      throw new InternalServerErrorException(`No user found to run the unsnooze of '${message._id}'`);
    }

    const contextKeys = message.contextKeys ?? parentNotification.contextKeys;

    return this.jobRepository.create({
      _id: JobRepository.createObjectId(),
      identifier: message.templateIdentifier,
      transactionId: uuidv4(),
      /*
       * DELAYED (not PENDING): this job is enqueued directly with a delay,
       * bypassing AddJob. RunJob's atomic claim only accepts QUEUED/DELAYED.
       */
      status: JobStatusEnum.DELAYED,
      type: StepTypeEnum.IN_APP,
      delay,
      waitUntil: snoozeUntil.toISOString(),
      createdAt: Date.now().toString(),
      _parentId: null,
      _notificationId: message._notificationId,
      _templateId: message._templateId,
      _environmentId: environmentId,
      _organizationId: message._organizationId,
      _subscriberId: message._subscriberId,
      subscriberId,
      _userId: userId,
      providerId: message.providerId,
      step: this.buildUnsnoozeStep(message, workflow),
      // The unsnooze flag makes this payload differ from the notification's, so the job stores a full copy.
      payload: { ...(parentNotification.payload ?? {}), unsnooze: true },
      ...(message._actorId ? { _actorId: message._actorId } : {}),
      ...(contextKeys ? { contextKeys } : {}),
      ...(await this.getUnsnoozeJobExpiry(message, snoozeUntil)),
    });
  }

  /**
   * The step the message was sent from, as the workflow holds it now: matched by message template (a variant
   * resolves to its parent step), then by step identifier. A stub from the message when it no longer exists.
   */
  private buildUnsnoozeStep(
    message: MessageEntity,
    workflow: Pick<NotificationTemplateEntity, 'steps'> | null
  ): NotificationStepEntity {
    const messageTemplateId = message._messageTemplateId?.toString();
    const isFromMessageTemplate = (step: { _templateId?: string }) =>
      !!messageTemplateId && step._templateId?.toString() === messageTemplateId;
    const steps = workflow?.steps ?? [];
    const step =
      steps.find((item) => isFromMessageTemplate(item) || item.variants?.some(isFromMessageTemplate)) ??
      steps.find((item) => !!message.stepId && item.stepId === message.stepId);

    if (!step) {
      return {
        stepId: message.stepId,
        _templateId: messageTemplateId,
        active: true,
        template: { _id: messageTemplateId, type: StepTypeEnum.IN_APP },
      } as NotificationStepEntity;
    }

    const leanStep = toLeanStep(step);

    return {
      ...leanStep,
      template: { ...leanStep.template, type: StepTypeEnum.IN_APP },
      ...(step.variants ? { variants: step.variants.map(toLeanStep) } : {}),
    } as NotificationStepEntity;
  }

  private async getEnvironmentApiKeyUserId(message: MessageEntity): Promise<string | undefined> {
    const environment = await this.environmentRepository.findOne(
      { _id: message._environmentId, _organizationId: message._organizationId },
      'apiKeys._userId'
    );

    return environment?.apiKeys?.[0]?._userId;
  }

  private async markNotificationAsSnoozed(command: SnoozeNotificationCommand) {
    return this.markNotificationAs.execute(
      MarkNotificationAsCommand.create({
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        subscriberId: command.subscriberId,
        notificationId: command.notificationId,
        snoozedUntil: command.snoozeUntil,
        contextKeys: command.contextKeys,
      })
    );
  }
}
