import { Injectable } from '@nestjs/common';
import {
  FilterRunIfDone,
  InstrumentUsecase,
  RunFinalizer,
  WorkflowRunService,
  WorkflowRunStatusEnum,
} from '@novu/application-generic';
import { JobEntity, JobRepository, JobStatusEnum } from '@novu/dal';

import { SetJobAsFailedCommand } from './set-job-as.command';
import { UpdateJobStatusCommand } from './update-job-status.command';
import { UpdateJobStatus } from './update-job-status.usecase';

@Injectable()
export class SetJobAsFailed {
  constructor(
    private updateJobStatus: UpdateJobStatus,
    private jobRepository: JobRepository,
    private workflowRunService: WorkflowRunService,
    private filterRunIfDone: FilterRunIfDone,
    private runFinalizer: RunFinalizer
  ) {}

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

    /*
     * On every failure, not only when `isLastJobFailed`: that guess misses runs whose later steps were skipped or
     * finished before this job was failed. The ids come from the command: `updateStatus` returns the raw document,
     * whose ids aren't strings.
     */
    await this.filterRunIfDone.execute({
      notificationId: String(jobEntity._notificationId),
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });

    /*
     * The same guess decides whether the update above reported the run as ended. When it said no, the run may be
     * over all the same, so its final stage is asked here. It does nothing while a step can still run.
     */
    if (!command.isLastJobFailed) {
      await this.runFinalizer.finalizeRun({
        notificationId: String(jobEntity._notificationId),
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      });
    }

    return jobEntity;
  }
}
