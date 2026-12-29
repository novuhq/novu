import { JobEntity, JobStatusEnum } from '@novu/dal';
import { StepTypeEnum } from '@novu/shared';
import { add } from 'date-fns';
import { STEP_RUN_V2_JOB_PROJECTION } from '../analytic-logs/step-run-v2/step-run-v2.writer';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a run's jobs stay in Mongo after the run is over. */
export const JOB_EXPIRY_KEEP_MS = 7 * DAY_MS;

/** Dates are spread over this much, so the jobs of one large trigger are not all deleted in the same minute. */
export const JOB_EXPIRY_JITTER_MS = DAY_MS;

/**
 * Added to a job's date at creation for every delay or digest step of its workflow. Longer than the longest wait a
 * step may have (185 days), so a run that waits is never deleted before it ends.
 */
export const JOB_EXPIRY_WAIT_STEP_MS = 200 * DAY_MS;

/**
 * The job fields the final stage of a run reads: everything a step_runs_v2 row is built from, plus what tells
 * whether the run is over and when its jobs are due.
 */
export const FINAL_STAGE_JOB_PROJECTION = `${STEP_RUN_V2_JOB_PROJECTION} delay expireAt payload.unsnooze`;

export type FinalStageJob = Pick<
  JobEntity,
  | '_id'
  | '_environmentId'
  | '_organizationId'
  | '_notificationId'
  | 'type'
  | 'status'
  | 'providerId'
  | 'step'
  | 'digest'
  | 'scheduleExtensionsCount'
  | 'waitUntil'
  | 'createdAt'
  | 'updatedAt'
  | 'delay'
  | 'expireAt'
  | 'payload'
>;

/** A status a job never leaves on its own. `merged` is not one: a merged job ends with its digest owner's run. */
const FINISHED_STATUSES: readonly JobStatusEnum[] = [
  JobStatusEnum.COMPLETED,
  JobStatusEnum.FAILED,
  JobStatusEnum.CANCELED,
  JobStatusEnum.SKIPPED,
];

export function isFinishedJobStatus(status: JobStatusEnum): boolean {
  return FINISHED_STATUSES.includes(status);
}

export function jobExpiryJitterMs(): number {
  return Math.floor(Math.random() * JOB_EXPIRY_JITTER_MS);
}

/** A step that holds its run while it waits: the run can outlive the keep time before it ends. */
export function isWaitStepType(type: StepTypeEnum | undefined): boolean {
  return type === StepTypeEnum.DELAY || type === StepTypeEnum.DIGEST;
}

/** The job a snooze adds to a run: it shares the run's notification and has a delete date of its own. */
export function isUnsnoozeJob(job: Pick<JobEntity, 'type' | 'delay' | 'payload'>): boolean {
  return job.type === StepTypeEnum.IN_APP && !!job.delay && !!job.payload?.unsnooze;
}

/**
 * The delete date for jobs nothing can hold any longer: the jobs of a run that is over, counted from now, and a
 * job that waits until a known time (an unsnooze job, a step moved to the subscriber's schedule), counted from
 * that time.
 */
export function computeExpireAt(from: number, jitterMs: number = jobExpiryJitterMs()): Date {
  return new Date(from + JOB_EXPIRY_KEEP_MS + jitterMs);
}

/**
 * The delete date a run's jobs are created with, one value for the whole run. Without a delay or digest step it is
 * the final date. With one it is the latest date the run can still be going, and the final stage pulls it in once
 * the run is over.
 */
export function computeCreationExpireAt(
  stepTypes: (StepTypeEnum | undefined)[],
  now: number = Date.now(),
  jitterMs: number = jobExpiryJitterMs()
): Date {
  const waitSteps = stepTypes.filter(isWaitStepType).length;

  return new Date(now + JOB_EXPIRY_KEEP_MS + waitSteps * JOB_EXPIRY_WAIT_STEP_MS + jitterMs);
}

/**
 * Whether a job's date is later than any date the final stage would give it now. Jobs of a workflow that cannot
 * wait already carry their final date, so the final stage has nothing to write for them.
 */
export function needsPullIn(job: Pick<JobEntity, 'expireAt'>, now: number): boolean {
  if (!job.expireAt) {
    return false;
  }

  return new Date(job.expireAt).getTime() > now + JOB_EXPIRY_KEEP_MS + JOB_EXPIRY_JITTER_MS;
}

/**
 * Whether nothing can run or read the run's jobs any more.
 *
 * - Every job is completed, failed, canceled or skipped. A merged job is not: its run ends with its digest owner's.
 * - A canceled delay or digest still has a timer in the queue until `waitUntil`. When it fires the worker loads
 *   that job to hand the digest over to a promoted follower, so the run is not over before then. `firedJobId`
 *   names the job whose timer has just fired.
 * - Unsnooze jobs are not part of the run's chain and are ignored.
 */
export function isRunOver(
  jobs: Pick<JobEntity, '_id' | 'type' | 'status' | 'waitUntil' | 'delay' | 'payload'>[],
  { now = Date.now(), firedJobId }: { now?: number; firedJobId?: string } = {}
): boolean {
  const chainJobs = jobs.filter((job) => !isUnsnoozeJob(job));
  if (chainJobs.length === 0) {
    return false;
  }

  return chainJobs.every((job) => {
    if (!isFinishedJobStatus(job.status)) {
      return false;
    }

    return !isCanceledWaitWithPendingTimer(job, now, firedJobId);
  });
}

/**
 * Whether a run merged into a digest can go with its owner's run: each of its jobs is finished or merged. The owner
 * being over is the caller's knowledge.
 */
export function isMergedRunOver(
  jobs: Pick<JobEntity, '_id' | 'type' | 'status' | 'waitUntil' | 'delay' | 'payload'>[],
  now: number = Date.now()
): boolean {
  const chainJobs = jobs.filter((job) => !isUnsnoozeJob(job));
  if (chainJobs.length === 0) {
    return false;
  }

  return chainJobs.every((job) => {
    if (job.status !== JobStatusEnum.MERGED && !isFinishedJobStatus(job.status)) {
      return false;
    }

    return !isCanceledWaitWithPendingTimer(job, now);
  });
}

function isCanceledWaitWithPendingTimer(
  job: Pick<JobEntity, '_id' | 'type' | 'status' | 'waitUntil'>,
  now: number,
  firedJobId?: string
): boolean {
  if (job.status !== JobStatusEnum.CANCELED || !isWaitStepType(job.type) || !job.waitUntil) {
    return false;
  }

  if (firedJobId && String(job._id) === String(firedJobId)) {
    return false;
  }

  return new Date(job.waitUntil).getTime() > now;
}

/**
 * The earliest date a finished run's jobs may be deleted because of a digest with backoff: a later trigger looks
 * back for digest jobs created within the backoff window, and skips its own digest when it finds none. Undefined
 * when the run has no such digest.
 */
export function computeBackoffHoldUntil(jobs: Pick<JobEntity, 'type' | 'digest' | 'createdAt'>[]): number | undefined {
  let holdUntil: number | undefined;

  for (const job of jobs) {
    if (job.type !== StepTypeEnum.DIGEST || !job.digest) {
      continue;
    }

    const { backoffAmount, backoffUnit } = job.digest as { backoffAmount?: number; backoffUnit?: string };
    const createdAt = new Date(job.createdAt);
    if (!backoffAmount || !backoffUnit || Number.isNaN(createdAt.getTime())) {
      continue;
    }

    const windowEnd = add(createdAt, { [backoffUnit]: backoffAmount }).getTime();
    if (!Number.isNaN(windowEnd) && (holdUntil === undefined || windowEnd > holdUntil)) {
      holdUntil = windowEnd;
    }
  }

  return holdUntil;
}
