import { Inject, Injectable } from '@nestjs/common';
import {
  FeatureFlagsService,
  type ISensitiveFieldFilter,
  isActionStepType,
  isMainDigest,
  LogRepository,
  MessageInteractionService,
  MessageInteractionTrace,
  PinoLogger,
  SENSITIVE_FIELD_FILTER,
  StepRunV2Writer,
  StepType,
} from '@novu/application-generic';
import { JobEntity, JobRepository, JobStatusEnum } from '@novu/dal';
import { DeliveryLifecycleDetail, DeliveryLifecycleStatusEnum, FeatureFlagsKeysEnum, StepTypeEnum } from '@novu/shared';

import { CancelDelayedCommand } from './cancel-delayed.command';

/** How many canceled runs are filtered at once. */
const FILTER_CONCURRENCY = 20;

@Injectable()
export class CancelDelayed {
  constructor(
    private jobRepository: JobRepository,
    private messageInteractionService: MessageInteractionService,
    private logger: PinoLogger,
    private stepRunV2Writer: StepRunV2Writer,
    private featureFlagsService: FeatureFlagsService,
    @Inject(SENSITIVE_FIELD_FILTER) private sensitiveFieldFilter: ISensitiveFieldFilter
  ) {
    this.logger.setContext(this.constructor.name);
  }

  public async execute(command: CancelDelayedCommand): Promise<boolean> {
    let jobs: JobEntity[] = await this.jobRepository.find({
      _environmentId: command.environmentId,
      transactionId: command.transactionId,
      status: [JobStatusEnum.DELAYED, JobStatusEnum.MERGED],
    });

    if (!jobs?.length) {
      return false;
    }

    if (jobs.find((job) => job.type && isActionStepType(job.type))) {
      const possiblePendingJobs: JobEntity[] = await this.jobRepository.find({
        _environmentId: command.environmentId,
        transactionId: command.transactionId,
        status: [JobStatusEnum.PENDING],
      });

      jobs = [...jobs, ...possiblePendingJobs];
    }

    await this.jobRepository.update(
      {
        _environmentId: command.environmentId,
        _id: {
          $in: jobs.map((job) => job._id),
        },
      },
      {
        $set: {
          status: JobStatusEnum.CANCELED,
          deliveryLifecycleState: {
            status: DeliveryLifecycleStatusEnum.CANCELED,
            detail: DeliveryLifecycleDetail.EXECUTION_CANCELED_BY_USER,
          },
        },
      }
    );

    this.stepRunV2Writer.writeByIds({
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      jobIds: jobs.map((job) => job._id),
    });

    await this.recordCancellationTraces(jobs);

    const mainDigestJob = jobs.find((job) => isMainDigest(job.type, job.status));
    if (mainDigestJob) {
      await this.assignNextDigestJob(mainDigestJob);
    }

    // After the promotion: the canceled owner's followers point at the promoted one by then, so they wait for its run
    // instead of being filtered with the canceled one.
    await this.filterCanceledRuns(command, jobs);

    return true;
  }

  /**
   * A canceled run has no job left to run, so its stored copies are filtered now. Only for organizations with the data
   * privacy flag, read in memory first, so the others pay no read per canceled run. Never fails the cancel.
   */
  private async filterCanceledRuns(command: CancelDelayedCommand, jobs: JobEntity[]): Promise<void> {
    const isDataPrivacyEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
      defaultValue: false,
      organization: { _id: command.organizationId },
    });
    if (!isDataPrivacyEnabled) {
      return;
    }

    // A transaction holds a run per subscriber, so a broadcast's runs are filtered a batch at a time.
    const notificationIds = [...new Set(jobs.map((job) => job._notificationId))];
    for (let start = 0; start < notificationIds.length; start += FILTER_CONCURRENCY) {
      await Promise.all(
        notificationIds
          .slice(start, start + FILTER_CONCURRENCY)
          .map((notificationId) => this.filterRun(command, notificationId))
      );
    }
  }

  private async filterRun(command: CancelDelayedCommand, notificationId: string): Promise<void> {
    try {
      await this.sensitiveFieldFilter.filterRun({
        notificationId,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      });
    } catch (error) {
      this.logger.error({ err: error, notificationId }, 'Failed to filter the sensitive fields of a canceled run');
    }
  }

  private async assignNextDigestJob(job: JobEntity): Promise<void> {
    const mainFollowerDigestJob = await this.jobRepository.findOne(
      {
        _mergedDigestId: job._id,
        status: JobStatusEnum.MERGED,
        type: StepTypeEnum.DIGEST,
        _environmentId: job._environmentId,
        _subscriberId: job._subscriberId,
      },
      '',
      {
        query: { sort: { createdAt: 1 } },
      }
    );

    // meaning that only one trigger was send, and it was cancelled in the CancelDelayed.execute
    if (!mainFollowerDigestJob) {
      return;
    }

    // update new main follower from Merged to Delayed
    const promotedFollower = await this.jobRepository.findOneAndUpdate(
      {
        _environmentId: job._environmentId,
        status: JobStatusEnum.MERGED,
        _id: mainFollowerDigestJob._id,
      },
      {
        $set: {
          status: JobStatusEnum.DELAYED,
          _mergedDigestId: null,
        },
      },
      { new: true }
    );
    this.stepRunV2Writer.write(promotedFollower);

    // update all main follower children jobs to pending status
    const followerChildJobs = await this.jobRepository.updateAllChildJobStatus(
      mainFollowerDigestJob,
      JobStatusEnum.PENDING,
      mainFollowerDigestJob._id
    );
    this.stepRunV2Writer.writeMany(followerChildJobs);

    // update all jobs that were merged into the old main digest job to point to the new follower
    await this.jobRepository.update(
      {
        _environmentId: job._environmentId,
        status: JobStatusEnum.MERGED,
        _mergedDigestId: job._id,
      },
      {
        $set: {
          _mergedDigestId: mainFollowerDigestJob._id,
        },
      }
    );
  }

  private async recordCancellationTraces(jobs: JobEntity[]): Promise<void> {
    try {
      const interactionTraces: MessageInteractionTrace[] = jobs.map((job) => ({
        created_at: LogRepository.formatDateTime64(new Date()),
        organization_id: job._organizationId,
        environment_id: job._environmentId,
        user_id: job._userId || '',
        subscriber_id: job._subscriberId ?? '',
        external_subscriber_id: job.subscriberId ?? '',
        event_type: 'step_canceled' as const,
        title: 'Step canceled',
        message: 'Step execution was canceled by Novu platform user',
        raw_data: JSON.stringify({
          message: 'Step execution was canceled by Novu platform user',
        }),
        status: 'success' as const,
        entity_id: job._id,
        step_run_type: this.mapStepTypeEnumToStepType(job.type) ?? '',
        workflow_run_identifier: job.identifier || '',
        _notificationId: job._notificationId,
        workflow_id: job._templateId,
        provider_id: '',
      }));

      await this.messageInteractionService.trace(
        interactionTraces,
        DeliveryLifecycleStatusEnum.CANCELED,
        DeliveryLifecycleDetail.EXECUTION_CANCELED_BY_USER
      );
    } catch (error) {
      this.logger.error({ err: error }, 'Failed to create cancel traces');
    }
  }

  private mapStepTypeEnumToStepType(stepType: StepTypeEnum | undefined): StepType | null {
    switch (stepType) {
      case StepTypeEnum.EMAIL:
        return 'email';
      case StepTypeEnum.SMS:
        return 'sms';
      case StepTypeEnum.IN_APP:
        return 'in_app';
      case StepTypeEnum.PUSH:
        return 'push';
      case StepTypeEnum.CHAT:
        return 'chat';
      case StepTypeEnum.DIGEST:
        return 'digest';
      case StepTypeEnum.THROTTLE:
        return 'throttle';
      case StepTypeEnum.TRIGGER:
        return 'trigger';
      case StepTypeEnum.DELAY:
        return 'delay';
      case StepTypeEnum.CUSTOM:
        return 'custom';
      case StepTypeEnum.HTTP_REQUEST:
        return 'http_request';
      default:
        return null;
    }
  }
}
