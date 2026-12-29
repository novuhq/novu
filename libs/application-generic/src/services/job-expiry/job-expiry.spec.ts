import { JobEntity, JobStatusEnum } from '@novu/dal';
import { StepTypeEnum } from '@novu/shared';
import {
  computeBackoffHoldUntil,
  computeCreationExpireAt,
  computeExpireAt,
  isMergedRunOver,
  isRunOver,
  isUnsnoozeJob,
  JOB_EXPIRY_JITTER_MS,
  JOB_EXPIRY_KEEP_MS,
  JOB_EXPIRY_WAIT_STEP_MS,
  jobExpiryJitterMs,
  needsPullIn,
} from './job-expiry';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

function job(overrides: Partial<JobEntity> = {}): JobEntity {
  return {
    _id: 'job-1',
    type: StepTypeEnum.EMAIL,
    status: JobStatusEnum.COMPLETED,
    createdAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  } as JobEntity;
}

const unsnoozeJob = (status: JobStatusEnum) =>
  job({ _id: 'unsnooze', type: StepTypeEnum.IN_APP, status, delay: 60_000, payload: { unsnooze: true } });

describe('job expiry rules', () => {
  describe('dates', () => {
    it('keeps the jitter within a day', () => {
      for (let i = 0; i < 100; i += 1) {
        const jitter = jobExpiryJitterMs();

        expect(jitter).toBeGreaterThanOrEqual(0);
        expect(jitter).toBeLessThan(JOB_EXPIRY_JITTER_MS);
      }
    });

    it('dates a job 7 days plus jitter after the given time', () => {
      expect(computeExpireAt(NOW, 0).getTime()).toBe(NOW + JOB_EXPIRY_KEEP_MS);
      expect(computeExpireAt(NOW, HOUR_MS).getTime()).toBe(NOW + JOB_EXPIRY_KEEP_MS + HOUR_MS);
    });

    it('creates a workflow without delay or digest steps with its final date', () => {
      const expireAt = computeCreationExpireAt(
        [StepTypeEnum.TRIGGER, StepTypeEnum.IN_APP, StepTypeEnum.EMAIL, StepTypeEnum.THROTTLE],
        NOW,
        HOUR_MS
      );

      expect(expireAt.getTime()).toBe(NOW + JOB_EXPIRY_KEEP_MS + HOUR_MS);
      expect(needsPullIn({ expireAt: expireAt.toISOString() }, NOW)).toBe(false);
    });

    it('creates a workflow that can wait with a far date, 200 days for each delay or digest step', () => {
      const expireAt = computeCreationExpireAt(
        [StepTypeEnum.TRIGGER, StepTypeEnum.DIGEST, StepTypeEnum.EMAIL, StepTypeEnum.DELAY, StepTypeEnum.SMS],
        NOW,
        0
      );

      expect(expireAt.getTime()).toBe(NOW + JOB_EXPIRY_KEEP_MS + 2 * JOB_EXPIRY_WAIT_STEP_MS);
      expect(needsPullIn({ expireAt: expireAt.toISOString() }, NOW)).toBe(true);
    });

    it('still pulls a far date in when the run ends after its longest allowed wait', () => {
      const expireAt = computeCreationExpireAt([StepTypeEnum.DELAY], NOW, 0);
      const runEnd = NOW + 185 * 24 * HOUR_MS;

      expect(needsPullIn({ expireAt: expireAt.toISOString() }, runEnd)).toBe(true);
    });

    it('never pulls in a job without a date', () => {
      expect(needsPullIn({}, NOW)).toBe(false);
    });
  });

  describe('isRunOver', () => {
    it('is over when every job is completed, failed, canceled or skipped', () => {
      const jobs = [
        job({ _id: 'a', type: StepTypeEnum.TRIGGER }),
        job({ _id: 'b', status: JobStatusEnum.FAILED }),
        job({ _id: 'c', status: JobStatusEnum.CANCELED }),
        job({ _id: 'd', status: JobStatusEnum.SKIPPED }),
      ];

      expect(isRunOver(jobs, { now: NOW })).toBe(true);
    });

    it.each([
      JobStatusEnum.PENDING,
      JobStatusEnum.QUEUED,
      JobStatusEnum.RUNNING,
      JobStatusEnum.DELAYED,
      JobStatusEnum.MERGED,
    ])('is not over while a job is %s', (status) => {
      expect(isRunOver([job({ _id: 'a' }), job({ _id: 'b', status })], { now: NOW })).toBe(false);
    });

    it('is not over without jobs', () => {
      expect(isRunOver([], { now: NOW })).toBe(false);
      expect(isRunOver([unsnoozeJob(JobStatusEnum.DELAYED)], { now: NOW })).toBe(false);
    });

    it('ignores an unsnooze job that still waits', () => {
      expect(isUnsnoozeJob(unsnoozeJob(JobStatusEnum.DELAYED))).toBe(true);
      expect(isRunOver([job(), unsnoozeJob(JobStatusEnum.DELAYED)], { now: NOW })).toBe(true);
    });

    it('does not take a delayed in-app step for an unsnooze job', () => {
      const delayedInApp = job({
        type: StepTypeEnum.IN_APP,
        status: JobStatusEnum.DELAYED,
        delay: 60_000,
        payload: {},
      });

      expect(isUnsnoozeJob(delayedInApp)).toBe(false);
      expect(isRunOver([delayedInApp], { now: NOW })).toBe(false);
    });

    it.each([StepTypeEnum.DELAY, StepTypeEnum.DIGEST])(
      'is not over while a canceled %s still has its timer in the queue',
      (type) => {
        const canceled = job({
          _id: 'wait',
          type,
          status: JobStatusEnum.CANCELED,
          waitUntil: new Date(NOW + HOUR_MS).toISOString(),
        });
        const rest = job({ _id: 'email', status: JobStatusEnum.CANCELED });

        expect(isRunOver([canceled, rest], { now: NOW })).toBe(false);
        expect(isRunOver([canceled, rest], { now: NOW + 2 * HOUR_MS })).toBe(true);
        expect(isRunOver([canceled, rest], { now: NOW, firedJobId: 'wait' })).toBe(true);
      }
    );

    it('is over with a canceled channel job that waited for the subscriber schedule', () => {
      const canceled = job({ status: JobStatusEnum.CANCELED, waitUntil: new Date(NOW + HOUR_MS).toISOString() });

      expect(isRunOver([canceled], { now: NOW })).toBe(true);
    });
  });

  describe('isMergedRunOver', () => {
    it('accepts merged jobs next to finished ones', () => {
      const jobs = [
        job({ _id: 'trigger', type: StepTypeEnum.TRIGGER }),
        job({ _id: 'digest', type: StepTypeEnum.DIGEST, status: JobStatusEnum.MERGED }),
        job({ _id: 'email', status: JobStatusEnum.MERGED }),
      ];

      expect(isMergedRunOver(jobs, NOW)).toBe(true);
      expect(isRunOver(jobs, { now: NOW })).toBe(false);
    });

    it('rejects a run with a job that can still run', () => {
      const jobs = [
        job({ _id: 'digest', type: StepTypeEnum.DIGEST, status: JobStatusEnum.MERGED }),
        job({ _id: 'email', status: JobStatusEnum.PENDING }),
      ];

      expect(isMergedRunOver(jobs, NOW)).toBe(false);
    });

    it('accepts a merged run that was canceled: its digest never had a timer of its own', () => {
      const jobs = [
        job({ _id: 'trigger', type: StepTypeEnum.TRIGGER }),
        job({ _id: 'digest', type: StepTypeEnum.DIGEST, status: JobStatusEnum.CANCELED }),
        job({ _id: 'email', status: JobStatusEnum.CANCELED }),
      ];

      expect(isMergedRunOver(jobs, NOW)).toBe(true);
    });
  });

  describe('computeBackoffHoldUntil', () => {
    it('is undefined without a digest that uses backoff', () => {
      expect(computeBackoffHoldUntil([job(), job({ type: StepTypeEnum.DIGEST, digest: { amount: 5 } as never })])).toBe(
        undefined
      );
    });

    it('is the end of the longest backoff window, counted from the digest job', () => {
      const jobs = [
        job({
          type: StepTypeEnum.DIGEST,
          createdAt: '2026-12-01T09:00:00.000Z',
          digest: { backoffAmount: 10, backoffUnit: 'days' } as never,
        }),
        job({
          type: StepTypeEnum.DIGEST,
          createdAt: '2026-12-01T09:00:00.000Z',
          digest: { backoffAmount: 2, backoffUnit: 'hours' } as never,
        }),
      ];

      expect(computeBackoffHoldUntil(jobs)).toBe(Date.parse('2026-12-11T09:00:00.000Z'));
    });

    it('ignores a digest job whose creation time it cannot read', () => {
      const jobs = [
        job({
          type: StepTypeEnum.DIGEST,
          createdAt: 'not a date',
          digest: { backoffAmount: 5, backoffUnit: 'days' } as never,
        }),
      ];

      expect(computeBackoffHoldUntil(jobs)).toBe(undefined);
    });
  });
});
