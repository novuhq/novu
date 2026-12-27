import { Injectable, Logger } from '@nestjs/common';
import {
  BulkCreateExecutionDetails,
  buildStepRunTraceFromJob,
  FilterRunIfDone,
  InstrumentUsecase,
  mapEventTypeToTitle,
  RunFinalizer,
  StepRunV2Writer,
  TraceLogRepository,
} from '@novu/application-generic';
import { DalException, JobEntity, JobRepository } from '@novu/dal';
import { PlatformException } from '../../../shared/utils';
import { AddJob, mayHaveEndedRun } from '../add-job';
import { StoreSubscriberJobsCommand } from './store-subscriber-jobs.command';

@Injectable()
export class StoreSubscriberJobs {
  constructor(
    private addJob: AddJob,
    private jobRepository: JobRepository,
    protected bulkCreateExecutionDetails: BulkCreateExecutionDetails,
    private traceLogRepository: TraceLogRepository,
    private stepRunV2Writer: StepRunV2Writer,
    private filterRunIfDone: FilterRunIfDone,
    private runFinalizer: RunFinalizer
  ) {}

  @InstrumentUsecase()
  async execute(command: StoreSubscriberJobsCommand) {
    let storedJobs;
    try {
      storedJobs = await this.jobRepository.storeJobs(command.jobs);
    } catch (e) {
      if (e instanceof DalException) {
        throw new PlatformException(e.message);
      }
      throw e;
    }

    this.stepRunV2Writer.writeMany(storedJobs);

    await this.emitStepCreatedTraces(storedJobs);

    const firstJob = storedJobs[0];

    const addJobCommand = {
      userId: firstJob._userId,
      environmentId: firstJob._environmentId,
      organizationId: firstJob._organizationId,
      jobId: firstJob._id,
      job: firstJob,
      bridge: firstJob.bridge,
      controlVariables: firstJob.controlVariables,
    };

    const addJobResult = await this.addJob.execute(addJobCommand);

    // No worker job may be left to filter a run its skipped first step ended.
    if (mayHaveEndedRun(addJobResult)) {
      await this.filterRunIfDone.execute({
        notificationId: firstJob._notificationId,
        environmentId: firstJob._environmentId,
        organizationId: firstJob._organizationId,
      });
      await this.runFinalizer.finalizeRun({
        notificationId: firstJob._notificationId,
        environmentId: firstJob._environmentId,
        organizationId: firstJob._organizationId,
      });
    }
  }

  private async emitStepCreatedTraces(storedJobs: JobEntity[]): Promise<void> {
    if (storedJobs.length === 0) {
      return;
    }

    try {
      await this.traceLogRepository.createStepRun(
        storedJobs.map((job) =>
          buildStepRunTraceFromJob(job, {
            event_type: 'step_created',
            title: mapEventTypeToTitle('step_created'),
            status: 'success',
          })
        )
      );
    } catch (error) {
      Logger.error({ err: error, jobIds: storedJobs.map((job) => job._id) }, 'Failed to emit step_created traces');
    }
  }
}
