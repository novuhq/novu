import { BeforeApplicationShutdown, Injectable, Optional } from '@nestjs/common';
import { JobEntity, JobRepository, JobStatusEnum } from '@novu/dal';
import { FeatureFlagsKeysEnum, StepTypeEnum } from '@novu/shared';
import { PinoLogger } from '../../logging';
import { mapJobToStepRunV2 } from '../analytic-logs/step-run-v2/step-run-v2.mapper';
import { StepRunV2Repository } from '../analytic-logs/step-run-v2/step-run-v2.repository';
import { StepRunV2Row } from '../analytic-logs/step-run-v2/step-run-v2.schema';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { MetricsService } from '../metrics/metrics.service';
import {
  computeBackoffHoldUntil,
  computeExpireAt,
  FINAL_STAGE_JOB_PROJECTION,
  FinalStageJob,
  isFinishedJobStatus,
  isMergedRunOver,
  isRunOver,
  isUnsnoozeJob,
  JOB_EXPIRY_KEEP_MS,
  needsPullIn,
} from './job-expiry';

/** Runs whose final step statuses ClickHouse confirmed. */
export const JOB_EXPIRY_FINALIZED_METRIC = 'job_expiry.finalized';
/** Runs whose final write failed: their jobs keep the date they were created with. */
export const JOB_EXPIRY_FINAL_WRITE_ERROR_METRIC = 'job_expiry.final_write_error';
/** Runs not finalized because too many were waiting for ClickHouse: their jobs keep the date they were created with. */
export const JOB_EXPIRY_DROPPED_METRIC = 'job_expiry.dropped';
/** Runs whose jobs were given a later date because a job started waiting past the date they had. */
export const JOB_EXPIRY_DATE_EXTENDED_METRIC = 'job_expiry.date_extended';

export const RUN_FINALIZER_FLUSH_INTERVAL_MS = 1000;
export const RUN_FINALIZER_FLUSH_AT_ROWS = 1000;
/** Rows waiting for the next insert; beyond this, finished runs are dropped rather than held in memory. */
export const RUN_FINALIZER_MAX_PENDING_ROWS = 10_000;

/** More jobs than any run has. A run that returns this many is left alone: the read may have missed some. */
const RUN_JOBS_READ_LIMIT = 1000;
const MERGED_RUNS_CHUNK_SIZE = 100;
const PULL_IN_CHUNK_SIZE = 1000;

type RunIds = { environmentId: string; organizationId: string; notificationId: string };

export type FinalizeRunParams = RunIds & {
  /**
   * The run's jobs, all of them, as just read from the primary with `FINAL_STAGE_JOB_PROJECTION` by a caller that
   * has checked `isEnabled`. Left out, they are read here.
   */
  jobs?: FinalStageJob[];
  /** The canceled delay or digest job whose queue timer has just fired, when that is why the run may be over. */
  firedJobId?: string;
};

type FinishedRun = {
  environmentId: string;
  rows: StepRunV2Row[];
  /** The jobs whose date is later than the final one. Empty for a workflow that cannot wait. */
  pullInJobIds: string[];
  /**
   * A digest with backoff keeps the run's jobs at least until then: a later trigger looks back for them. When that
   * is after the final date, `heldJobIds` get this date instead, even where it is later than the one they have.
   */
  holdUntil?: number;
  /** Every dated job of the run's chain, for `holdUntil`. */
  heldJobIds?: string[];
};

/**
 * The final stage of a workflow run under `IS_JOB_EXPIRY_ENABLED`: the one place that decides a run is over and
 * lets Mongo delete its jobs.
 *
 * `finalizeRun` is called wherever a run may have just ended. When every job of the run is finished, the run is
 * added to an in-memory batch. About once a second the batch writes the final step statuses of its runs to
 * step_runs_v2 in one insert that waits for ClickHouse, and only after that succeeds pulls the jobs' `expireAt` in
 * to about 7 days from now. Runs merged into a digest are finalized with their owner's run.
 *
 * Nothing here can delete a job early: a date is only ever moved earlier for a run that is over, and when the
 * final write fails, the process stops, or the batch is full, the jobs keep the date they were created with.
 * Callers never wait for ClickHouse. `finalizeRun` never throws; `holdRunUntil` does when its write fails, because
 * the wait it protects must not start without it.
 */
@Injectable()
export class RunFinalizer implements BeforeApplicationShutdown {
  private pending: FinishedRun[] = [];
  private pendingRows = 0;
  private timer?: NodeJS.Timeout;
  private flushing: Promise<void> = Promise.resolve();

  constructor(
    private jobRepository: JobRepository,
    private stepRunV2Repository: StepRunV2Repository,
    private featureFlagsService: FeatureFlagsService,
    private logger: PinoLogger,
    @Optional() private metricsService?: MetricsService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Whether new jobs get a delete date and finished runs are finalized. Never without ClickHouse: the step
   * statuses would be gone with the jobs. The flag is read in memory.
   */
  async isEnabled({ organizationId, environmentId }: Omit<RunIds, 'notificationId'>): Promise<boolean> {
    if (!this.stepRunV2Repository.isConfigured()) {
      return false;
    }

    return this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_JOB_EXPIRY_ENABLED,
      defaultValue: false,
      organization: { _id: organizationId },
      environment: { _id: environmentId },
    });
  }

  /**
   * Finalizes the run if it is over, and does nothing otherwise, so it is safe to call at every point a run may
   * have ended and safe to call twice. Runs whose jobs carry no date (created with the flag off) are left alone.
   */
  async finalizeRun({ jobs: passedJobs, firedJobId, ...run }: FinalizeRunParams): Promise<void> {
    try {
      const jobs = passedJobs ?? (await this.readRunJobs(run));
      if (!jobs?.some((job) => job.expireAt)) {
        return;
      }

      const now = Date.now();
      if (!isRunOver(jobs, { now, firedJobId })) {
        this.confirmFinishedUnsnoozeJobs(run.environmentId, jobs);

        return;
      }

      this.add(this.toFinishedRun(run.environmentId, jobs, now));

      const digestJobIds = jobs.filter((job) => job.type === StepTypeEnum.DIGEST).map((job) => String(job._id));
      if (digestJobIds.length > 0) {
        // Not awaited: a digest can own thousands of merged runs. They are read and finalized a chunk at a time.
        void this.finalizeMergedRuns(run.environmentId, digestJobIds);
      }
    } catch (error: unknown) {
      this.logger.warn({ err: error, nv: run }, 'Failed to finalize a workflow run that may have ended');
    }
  }

  /**
   * For a job that starts waiting until `waitUntil`: when the date its run was created with is too early for that
   * wait, the run's jobs get a later one. Expected for a step moved to the subscriber's schedule in a workflow
   * without delay or digest steps; for a delay or digest it means the wait is longer than the date allows for.
   *
   * Throws when the date cannot be moved. The caller has not queued the wait yet, and must not: with the old date
   * Mongo could delete the run's jobs before the wait ends. Its own job then fails and is retried, like for the
   * `waitUntil` write just before.
   */
  async holdRunUntil(
    job: Pick<JobEntity, '_id' | '_environmentId' | '_notificationId' | 'type' | 'expireAt'>,
    waitUntil: Date
  ): Promise<void> {
    if (!job.expireAt || new Date(job.expireAt).getTime() >= waitUntil.getTime() + JOB_EXPIRY_KEEP_MS) {
      return;
    }

    try {
      await this.jobRepository.extendRunExpiry(
        String(job._environmentId),
        String(job._notificationId),
        computeExpireAt(waitUntil.getTime())
      );
      this.metricsService?.recordMetric(JOB_EXPIRY_DATE_EXTENDED_METRIC, 1);
      this.logger.info(
        { nv: { jobId: job._id, stepType: job.type, expireAt: job.expireAt, waitUntil } },
        'Moved the delete date of a workflow run for a job that waits past it'
      );
    } catch (error: unknown) {
      this.logger.error(
        { err: error, nv: { jobId: job._id, stepType: job.type, expireAt: job.expireAt, waitUntil } },
        'Failed to move the delete date of a workflow run for a job that waits past it'
      );

      throw error;
    }
  }

  /** Writes what is pending now. Resolves once that write, and every write before it, is done. Never rejects. */
  flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.flushPending());

    return this.flushing;
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }

    await this.flush();
  }

  private async readRunJobs(run: RunIds): Promise<FinalStageJob[] | undefined> {
    if (!(await this.isEnabled(run))) {
      return undefined;
    }

    const jobs: FinalStageJob[] = await this.jobRepository.find(
      { _environmentId: run.environmentId, _notificationId: run.notificationId },
      FINAL_STAGE_JOB_PROJECTION,
      { limit: RUN_JOBS_READ_LIMIT }
    );

    return jobs.length < RUN_JOBS_READ_LIMIT ? jobs : undefined;
  }

  private toFinishedRun(environmentId: string, jobs: FinalStageJob[], now: number): FinishedRun {
    // An unsnooze job is not part of the chain that ended: it has a date of its own and may still be waiting. Its
    // final status is confirmed with the rest once it has one.
    const chainJobs = jobs.filter((job) => !isUnsnoozeJob(job));
    const finishedJobs = jobs.filter((job) => !isUnsnoozeJob(job) || isFinishedJobStatus(job.status));

    return {
      environmentId: String(environmentId),
      // A job that cannot be mapped throws, and the run is left with the date it was created with.
      rows: finishedJobs.map((job) => mapJobToStepRunV2(job as JobEntity)),
      pullInJobIds: chainJobs.filter((job) => needsPullIn(job, now)).map((job) => String(job._id)),
      holdUntil: computeBackoffHoldUntil(chainJobs),
      heldJobIds: chainJobs.filter((job) => job.expireAt).map((job) => String(job._id)),
    };
  }

  /**
   * An unsnooze job has a date of its own, so its final status is confirmed without its run's chain: the chain can
   * still be going when the unsnooze job expires, or be deleted already when it fires. No date is moved.
   */
  private confirmFinishedUnsnoozeJobs(environmentId: string, jobs: FinalStageJob[]): void {
    const finishedUnsnoozeJobs = jobs.filter(
      (job) => isUnsnoozeJob(job) && job.expireAt && isFinishedJobStatus(job.status)
    );
    if (finishedUnsnoozeJobs.length === 0) {
      return;
    }

    this.add({
      environmentId: String(environmentId),
      rows: finishedUnsnoozeJobs.map((job) => mapJobToStepRunV2(job as JobEntity)),
      pullInJobIds: [],
    });
  }

  private add(run: FinishedRun): void {
    if (this.pendingRows + run.rows.length > RUN_FINALIZER_MAX_PENDING_ROWS) {
      this.metricsService?.recordMetric(JOB_EXPIRY_DROPPED_METRIC, 1);
      this.logger.warn(
        { pendingRows: this.pendingRows, droppedRows: run.rows.length },
        'Not finalizing a workflow run: too many final writes pending'
      );

      return;
    }

    this.pending.push(run);
    this.pendingRows += run.rows.length;

    if (!this.timer) {
      this.timer = setInterval(() => void this.flush(), RUN_FINALIZER_FLUSH_INTERVAL_MS);
      // The worker's shutdown hook writes what is left; the timer alone must not keep a process alive.
      this.timer.unref?.();
    }

    if (this.pendingRows >= RUN_FINALIZER_FLUSH_AT_ROWS) {
      void this.flush();
    }
  }

  private async flushPending(): Promise<void> {
    const runs = this.pending;
    if (runs.length === 0) {
      return;
    }

    this.pending = [];
    this.pendingRows = 0;

    try {
      await this.stepRunV2Repository.insertManyAndWait(runs.flatMap((run) => run.rows));
    } catch (error: unknown) {
      this.metricsService?.recordMetric(JOB_EXPIRY_FINAL_WRITE_ERROR_METRIC, runs.length);
      this.logger.error(
        { err: error, runCount: runs.length },
        'Failed to write the final step statuses of finished workflow runs; their jobs keep their delete date'
      );

      return;
    }

    await this.pullIn(runs);
    this.metricsService?.recordMetric(JOB_EXPIRY_FINALIZED_METRIC, runs.length);
  }

  /** One date for the batch, so its jobs are updated with one write per environment. */
  private async pullIn(runs: FinishedRun[]): Promise<void> {
    const batchExpireAt = computeExpireAt(Date.now()).getTime();
    const groups = new Map<string, { environmentId: string; expireAt: number; isHeld: boolean; jobIds: string[] }>();

    for (const run of runs) {
      // A lookback window that ends after the final date holds the run until then, also past the date it has now.
      const isHeld = run.holdUntil !== undefined && run.holdUntil > batchExpireAt;
      const jobIds = isHeld ? (run.heldJobIds ?? []) : run.pullInJobIds;
      if (jobIds.length === 0) {
        continue;
      }

      const expireAt = isHeld ? (run.holdUntil as number) : batchExpireAt;
      const key = `${run.environmentId}:${expireAt}:${isHeld}`;
      const group = groups.get(key) ?? { environmentId: run.environmentId, expireAt, isHeld, jobIds: [] };
      group.jobIds.push(...jobIds);
      groups.set(key, group);
    }

    for (const { environmentId, expireAt, isHeld, jobIds } of groups.values()) {
      for (let start = 0; start < jobIds.length; start += PULL_IN_CHUNK_SIZE) {
        const chunk = jobIds.slice(start, start + PULL_IN_CHUNK_SIZE);
        try {
          if (isHeld) {
            await this.jobRepository.setExpiry(environmentId, chunk, new Date(expireAt));
          } else {
            await this.jobRepository.pullInExpiry(environmentId, chunk, new Date(expireAt));
          }
        } catch (error: unknown) {
          this.logger.error(
            { err: error, environmentId, jobCount: jobIds.length },
            'Failed to pull in the delete date of finished workflow runs; their jobs keep the date they have'
          );
        }
      }
    }
  }

  /**
   * Finalizes the runs merged into the digests of a run that is over. Their merged jobs were waiting for this run,
   * so they are finished with it. A merged run can own an earlier digest of its own, whose merged runs follow in
   * the next round.
   */
  private async finalizeMergedRuns(environmentId: string, ownerDigestJobIds: string[]): Promise<void> {
    try {
      const seenOwners = new Set(ownerDigestJobIds);
      let owners = ownerDigestJobIds;

      while (owners.length > 0) {
        const nextOwners: string[] = [];
        let runIds = new Set<string>();

        for await (const mergedJob of this.jobRepository.findBatch(
          { _environmentId: environmentId, _mergedDigestId: { $in: owners } },
          '_notificationId'
        )) {
          runIds.add(String(mergedJob._notificationId));

          if (runIds.size >= MERGED_RUNS_CHUNK_SIZE) {
            nextOwners.push(...(await this.finalizeMergedRunsChunk(environmentId, [...runIds], seenOwners)));
            runIds = new Set();
          }
        }

        if (runIds.size > 0) {
          nextOwners.push(...(await this.finalizeMergedRunsChunk(environmentId, [...runIds], seenOwners)));
        }

        owners = nextOwners;
      }
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, environmentId, ownerDigestJobIds },
        'Failed to finalize the workflow runs merged into a finished digest; their jobs keep their delete date'
      );
    }
  }

  /** Returns the digests these runs own themselves and that were not seen before. */
  private async finalizeMergedRunsChunk(
    environmentId: string,
    notificationIds: string[],
    seenOwners: Set<string>
  ): Promise<string[]> {
    const jobs: FinalStageJob[] = await this.jobRepository.find(
      { _environmentId: environmentId, _notificationId: { $in: notificationIds } },
      FINAL_STAGE_JOB_PROJECTION
    );

    const jobsByRun = new Map<string, FinalStageJob[]>();
    for (const job of jobs) {
      const runId = String(job._notificationId);
      jobsByRun.set(runId, [...(jobsByRun.get(runId) ?? []), job]);
    }

    const now = Date.now();
    const ownedDigestJobIds: string[] = [];

    for (const runJobs of jobsByRun.values()) {
      if (!runJobs.some((job) => job.expireAt) || !isMergedRunOver(runJobs, now)) {
        continue;
      }

      try {
        this.add(this.toFinishedRun(environmentId, runJobs, now));
      } catch (error: unknown) {
        this.logger.warn({ err: error, environmentId }, 'Failed to finalize a workflow run merged into a digest');

        continue;
      }

      for (const job of runJobs) {
        const jobId = String(job._id);
        if (job.type === StepTypeEnum.DIGEST && job.status !== JobStatusEnum.MERGED && !seenOwners.has(jobId)) {
          seenOwners.add(jobId);
          ownedDigestJobIds.push(jobId);
        }
      }
    }

    // Waits for this chunk's write before the next chunk is read, so a large digest never fills the batch.
    await this.flush();

    return ownedDigestJobIds;
  }
}
