import { Injectable } from '@nestjs/common';
import {
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  DetailEnum,
  FilterRunIfDone,
  InstrumentUsecase,
  PinoLogger,
  RunFinalizer,
} from '@novu/application-generic';
import { JobRepository } from '@novu/dal';
import { ExecutionDetailsSourceEnum, ExecutionDetailsStatusEnum } from '@novu/shared';
import { PlatformException, shouldHaltOnStepFailure } from '../../../shared/utils';
import { CancelPendingSteps } from '../cancel-pending-steps';
import { QueueNextJob, QueueNextJobCommand } from '../queue-next-job';
import { HandleLastFailedJobCommand } from './handle-last-failed-job.command';

@Injectable()
export class HandleLastFailedJob {
  constructor(
    private createExecutionDetails: CreateExecutionDetails,
    private queueNextJob: QueueNextJob,
    private jobRepository: JobRepository,
    private logger: PinoLogger,
    private cancelPendingSteps: CancelPendingSteps,
    private filterRunIfDone: FilterRunIfDone,
    private runFinalizer: RunFinalizer
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * This use case is only meant to be executed when a backed off job is in the last of the retry
   * attempts allowed and has also failed.
   * We isolate it here as is a use case we would need to do a DB call and it will help to minimize
   * the amount of times that call will be made.
   */
  @InstrumentUsecase()
  public async execute(command: HandleLastFailedJobCommand): Promise<void> {
    const { jobId, error } = command;

    const job = await this.jobRepository.findOne({ _id: jobId, _environmentId: command.environmentId });
    if (!job) {
      const message = `Job ${jobId} not found when handling the failure of the latest attempt for a backed off job`;
      this.logger.error(message);
      throw new PlatformException(message);
    }

    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
        detail: DetailEnum.WEBHOOK_FILTER_FAILED_LAST_RETRY,
        source: ExecutionDetailsSourceEnum.WEBHOOK,
        status: ExecutionDetailsStatusEnum.PENDING,
        isTest: false,
        isRetry: true,
        raw: JSON.stringify({ message: JSON.parse(error.message).message }),
      })
    );

    if (shouldHaltOnStepFailure(job)) {
      // The step halts its workflow, so the steps after it won't run: as RunJob does for such a step without a retry.
      await this.cancelPendingSteps.execute(
        job,
        'Failed to cancel pending jobs after the last retry of a halting step'
      );
      await this.filterRunIfDone.execute({
        notificationId: job._notificationId,
        environmentId: job._environmentId,
        organizationId: job._organizationId,
      });
      // The steps after it were pending when the job was set as failed, so the run was not over then.
      await this.runFinalizer.finalizeRun({
        notificationId: job._notificationId,
        environmentId: job._environmentId,
        organizationId: job._organizationId,
      });

      return;
    }

    await this.queueNextJob.execute(
      QueueNextJobCommand.create({
        parentId: job?._id,
        environmentId: job?._environmentId,
        organizationId: job?._organizationId,
        userId: job?._userId,
        subscriberId: job?._subscriberId,
      })
    );
  }
}
