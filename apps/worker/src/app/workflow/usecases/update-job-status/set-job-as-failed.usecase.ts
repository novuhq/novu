import { Inject, Injectable } from '@nestjs/common';
import {
  FeatureFlagsService,
  InstrumentUsecase,
  type ISensitiveFieldFilter,
  PinoLogger,
  SENSITIVE_FIELD_FILTER,
  WorkflowRunService,
  WorkflowRunStatusEnum,
} from '@novu/application-generic';
import { JobEntity, JobRepository, JobStatusEnum } from '@novu/dal';
import { FeatureFlagsKeysEnum } from '@novu/shared';

import { SetJobAsFailedCommand } from './set-job-as.command';
import { UpdateJobStatusCommand } from './update-job-status.command';
import { UpdateJobStatus } from './update-job-status.usecase';

@Injectable()
export class SetJobAsFailed {
  constructor(
    private updateJobStatus: UpdateJobStatus,
    private jobRepository: JobRepository,
    private workflowRunService: WorkflowRunService,
    private featureFlagsService: FeatureFlagsService,
    @Inject(SENSITIVE_FIELD_FILTER) private sensitiveFieldFilter: ISensitiveFieldFilter,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  public async execute(command: SetJobAsFailedCommand, error: Error): Promise<JobEntity | null> {
    const jobEntity = await this.updateJobStatus.execute(
      UpdateJobStatusCommand.create({
        environmentId: command.environmentId,
        jobId: command.jobId,
        status: JobStatusEnum.FAILED,
      })
    );

    if (!jobEntity) {
      return null;
    }

    await this.jobRepository.setError(command.organizationId, command.jobId, error);

    await this.workflowRunService.updateDeliveryLifecycle({
      notificationId: jobEntity._notificationId,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      _subscriberId: jobEntity._subscriberId,
      workflowStatus: command.isLastJobFailed ? WorkflowRunStatusEnum.COMPLETED : WorkflowRunStatusEnum.PROCESSING,
      currentJob: { type: jobEntity.type, _id: jobEntity._id },
    });

    await this.filterSensitiveFieldsAtRunEnd(command, jobEntity);

    return jobEntity;
  }

  /**
   * Sets the run's sensitive fields to `[filtered]` if the failed job ended the run. Called on every failure, not only
   * when `isLastJobFailed`: that guess misses runs whose later steps were skipped or finished before this job was failed,
   * and the filter itself does nothing while a job of the run can still run. There's no notification here to read the
   * run's list from, so the in-memory flag comes first and organizations without Data privacy pay no read.
   * Best-effort: a failure is logged and never stops the job being reported as failed.
   */
  private async filterSensitiveFieldsAtRunEnd(command: SetJobAsFailedCommand, job: JobEntity): Promise<void> {
    try {
      const isDataPrivacyEnabled = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
        defaultValue: false,
        organization: { _id: command.organizationId },
      });

      if (!isDataPrivacyEnabled) {
        return;
      }

      await this.sensitiveFieldFilter.filterRun({
        notificationId: job._notificationId,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      });
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, nv: { jobId: job._id, notificationId: job._notificationId } },
        'Failed to filter the sensitive fields of a workflow run whose last job failed'
      );
    }
  }
}
