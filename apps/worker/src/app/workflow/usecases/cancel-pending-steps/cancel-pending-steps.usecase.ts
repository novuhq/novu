import { Injectable } from '@nestjs/common';
import {
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  DetailEnum,
  PinoLogger,
  StepRunV2Writer,
} from '@novu/application-generic';
import { JobEntity, JobRepository } from '@novu/dal';
import { ExecutionDetailsSourceEnum, ExecutionDetailsStatusEnum } from '@novu/shared';

/**
 * Cancels the pending steps of a failed step's chain, which won't run after it, and records each as canceled in its
 * step run and execution details. A failure is logged with `failureMessage` and never fails the caller.
 */
@Injectable()
export class CancelPendingSteps {
  constructor(
    private jobRepository: JobRepository,
    private stepRunV2Writer: StepRunV2Writer,
    private createExecutionDetails: CreateExecutionDetails,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(failedJob: JobEntity, failureMessage: string): Promise<void> {
    try {
      const canceledJobs = await this.jobRepository.cancelPendingJobs({
        transactionId: failedJob.transactionId,
        _environmentId: failedJob._environmentId,
        _subscriberId: failedJob._subscriberId,
        _templateId: failedJob._templateId,
      });
      if (canceledJobs.length === 0) {
        return;
      }

      this.stepRunV2Writer.writeByIds({
        environmentId: failedJob._environmentId,
        organizationId: failedJob._organizationId,
        jobIds: canceledJobs.map((canceledJob) => canceledJob._id),
      });
      for (const canceledJob of canceledJobs) {
        await this.createExecutionDetails.execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(canceledJob),
            detail: DetailEnum.STEP_CANCELED,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.FAILED,
            isTest: false,
            isRetry: false,
          })
        );
      }
    } catch (error: unknown) {
      this.logger.error(
        { err: error, nv: { jobId: failedJob._id, transactionId: failedJob.transactionId } },
        failureMessage
      );
    }
  }
}
