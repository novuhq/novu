import { JobEntity, JobRepository, JobStatusEnum } from '@novu/dal';
import { FeatureFlagsKeysEnum, StepTypeEnum } from '@novu/shared';
import { PinoLogger } from 'nestjs-pino';
import { StepRunV2Repository } from '../analytic-logs/step-run-v2/step-run-v2.repository';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { MetricsService } from '../metrics/metrics.service';
import {
  computeCreationExpireAt,
  FINAL_STAGE_JOB_PROJECTION,
  FinalStageJob,
  JOB_EXPIRY_JITTER_MS,
  JOB_EXPIRY_KEEP_MS,
} from './job-expiry';
import {
  JOB_EXPIRY_DATE_EXTENDED_METRIC,
  JOB_EXPIRY_DROPPED_METRIC,
  JOB_EXPIRY_FINAL_WRITE_ERROR_METRIC,
  JOB_EXPIRY_FINALIZED_METRIC,
  RUN_FINALIZER_FLUSH_AT_ROWS,
  RUN_FINALIZER_FLUSH_INTERVAL_MS,
  RUN_FINALIZER_MAX_PENDING_ROWS,
  RunFinalizer,
} from './run-finalizer.service';

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const RUN = { environmentId: 'env-1', organizationId: 'org-1', notificationId: 'run-1' };

/** The date of a workflow that cannot wait: final from the start. */
const NEAR_DATE = computeCreationExpireAt([StepTypeEnum.EMAIL], NOW, 0).toISOString();
/** The date of a workflow with one delay or digest step: the final stage pulls it in. */
const FAR_DATE = computeCreationExpireAt([StepTypeEnum.DIGEST], NOW, 0).toISOString();

function job(overrides: Partial<JobEntity> = {}): FinalStageJob {
  return {
    _id: 'job-1',
    _environmentId: 'env-1',
    _organizationId: 'org-1',
    _notificationId: 'run-1',
    status: JobStatusEnum.COMPLETED,
    type: StepTypeEnum.EMAIL,
    createdAt: '2026-12-01T09:59:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    step: { _id: 'step-1', _templateId: 'message-template-1', stepId: 'email-step', name: 'Email' },
    expireAt: FAR_DATE,
    ...overrides,
  } as FinalStageJob;
}

async function* asyncRows<T>(rows: T[]) {
  for (const row of rows) {
    yield row;
  }
}

function build({ configured = true, enabled = true } = {}) {
  const jobRepository = {
    find: vi.fn().mockResolvedValue([]),
    findBatch: vi.fn().mockImplementation(() => asyncRows([])),
    pullInExpiry: vi.fn().mockResolvedValue(1),
    setExpiry: vi.fn().mockResolvedValue(1),
    extendRunExpiry: vi.fn().mockResolvedValue(1),
  };
  const stepRunV2Repository = {
    isConfigured: vi.fn().mockReturnValue(configured),
    insertManyAndWait: vi.fn().mockResolvedValue(undefined),
  };
  const featureFlagsService = { getFlag: vi.fn().mockResolvedValue(enabled) };
  const logger = { setContext: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const metricsService = { recordMetric: vi.fn() };
  const finalizer = new RunFinalizer(
    jobRepository as unknown as JobRepository,
    stepRunV2Repository as unknown as StepRunV2Repository,
    featureFlagsService as unknown as FeatureFlagsService,
    logger as unknown as PinoLogger,
    metricsService as unknown as MetricsService
  );

  return { finalizer, jobRepository, stepRunV2Repository, featureFlagsService, logger, metricsService };
}

/** Lets the background work a finalizeRun call started (reading merged runs) reach its end. */
async function settle() {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

describe('RunFinalizer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('isEnabled', () => {
    it('is off without ClickHouse, whatever the flag says', async () => {
      const { finalizer, featureFlagsService } = build({ configured: false });

      expect(await finalizer.isEnabled(RUN)).toBe(false);
      expect(featureFlagsService.getFlag).not.toHaveBeenCalled();
    });

    it('follows IS_JOB_EXPIRY_ENABLED for the organization and environment', async () => {
      const { finalizer, featureFlagsService } = build({ enabled: false });

      expect(await finalizer.isEnabled(RUN)).toBe(false);
      expect(featureFlagsService.getFlag).toHaveBeenCalledWith({
        key: FeatureFlagsKeysEnum.IS_JOB_EXPIRY_ENABLED,
        defaultValue: false,
        organization: { _id: 'org-1' },
        environment: { _id: 'env-1' },
      });
    });
  });

  describe('finalizeRun', () => {
    it('writes the final rows of a finished run, waits for ClickHouse, then pulls the far date in', async () => {
      const { finalizer, jobRepository, stepRunV2Repository, metricsService } = build();
      let confirm: () => void = () => undefined;
      stepRunV2Repository.insertManyAndWait.mockReturnValue(
        new Promise<void>((resolve) => {
          confirm = resolve;
        })
      );

      await finalizer.finalizeRun({
        ...RUN,
        jobs: [job({ _id: 'trigger', type: StepTypeEnum.TRIGGER }), job({ _id: 'email' })],
      });

      expect(stepRunV2Repository.insertManyAndWait).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(RUN_FINALIZER_FLUSH_INTERVAL_MS);

      expect(stepRunV2Repository.insertManyAndWait).toHaveBeenCalledTimes(1);
      const rows = stepRunV2Repository.insertManyAndWait.mock.calls[0][0];
      expect(rows.map((row: { step_run_id: string }) => row.step_run_id)).toEqual(['trigger', 'email']);
      expect(rows[1]).toMatchObject({ status: 'completed', environment_id: 'env-1', workflow_run_id: 'run-1' });
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();

      confirm();
      await finalizer.flush();

      expect(jobRepository.pullInExpiry).toHaveBeenCalledTimes(1);
      const [environmentId, jobIds, expireAt] = jobRepository.pullInExpiry.mock.calls[0];
      expect(environmentId).toBe('env-1');
      expect(jobIds).toEqual(['trigger', 'email']);
      expect(expireAt.getTime()).toBeGreaterThanOrEqual(Date.now() + JOB_EXPIRY_KEEP_MS);
      expect(expireAt.getTime()).toBeLessThan(Date.now() + JOB_EXPIRY_KEEP_MS + JOB_EXPIRY_JITTER_MS);
      expect(metricsService.recordMetric).toHaveBeenCalledWith(JOB_EXPIRY_FINALIZED_METRIC, 1);
    });

    it('confirms the final rows of a workflow that cannot wait without writing to Mongo', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();

      await finalizer.finalizeRun({ ...RUN, jobs: [job({ expireAt: NEAR_DATE })] });
      await finalizer.flush();

      expect(stepRunV2Repository.insertManyAndWait).toHaveBeenCalledTimes(1);
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
    });

    it('leaves the date alone and counts the error when the final write fails', async () => {
      const { finalizer, jobRepository, stepRunV2Repository, metricsService, logger } = build();
      stepRunV2Repository.insertManyAndWait.mockRejectedValue(new Error('ClickHouse is down'));

      await finalizer.finalizeRun({ ...RUN, jobs: [job()] });
      await finalizer.flush();

      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
      expect(metricsService.recordMetric).toHaveBeenCalledWith(JOB_EXPIRY_FINAL_WRITE_ERROR_METRIC, 1);
      expect(metricsService.recordMetric).not.toHaveBeenCalledWith(JOB_EXPIRY_FINALIZED_METRIC, expect.anything());
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a job can still run', [job({ _id: 'a' }), job({ _id: 'b', status: JobStatusEnum.PENDING })]],
      ['the run is merged into a digest', [job({ _id: 'a' }), job({ _id: 'b', status: JobStatusEnum.MERGED })]],
      ['its jobs carry no date', [job({ expireAt: undefined })]],
      ['it has no jobs', []],
    ])('does nothing when %s', async (_name, jobs) => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();

      await finalizer.finalizeRun({ ...RUN, jobs });
      await finalizer.flush();

      expect(stepRunV2Repository.insertManyAndWait).not.toHaveBeenCalled();
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
      expect(jobRepository.find).not.toHaveBeenCalled();
    });

    it('waits for the queue timer of a canceled digest, and finalizes once it has fired', async () => {
      const { finalizer, stepRunV2Repository } = build();
      const jobs = [
        job({
          _id: 'digest',
          type: StepTypeEnum.DIGEST,
          status: JobStatusEnum.CANCELED,
          waitUntil: new Date(NOW + 60_000).toISOString(),
        }),
        job({ _id: 'email', status: JobStatusEnum.CANCELED }),
      ];

      await finalizer.finalizeRun({ ...RUN, jobs });
      await finalizer.flush();
      expect(stepRunV2Repository.insertManyAndWait).not.toHaveBeenCalled();

      await finalizer.finalizeRun({ ...RUN, jobs, firedJobId: 'digest' });
      await settle();
      await finalizer.flush();
      expect(stepRunV2Repository.insertManyAndWait).toHaveBeenCalledTimes(1);
    });

    it('is harmless twice: the same rows again, and a date only ever moved earlier', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();
      const jobs = [job()];

      await finalizer.finalizeRun({ ...RUN, jobs });
      await finalizer.finalizeRun({ ...RUN, jobs });
      await finalizer.flush();

      const rows = stepRunV2Repository.insertManyAndWait.mock.calls[0][0];
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual(rows[1]);
      // One write for both: `pullInExpiry` only matches jobs whose date is later than the new one.
      expect(jobRepository.pullInExpiry).toHaveBeenCalledTimes(1);
    });

    it('reads the jobs itself when none are passed, by environment and run', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();
      jobRepository.find.mockResolvedValue([job()]);

      await finalizer.finalizeRun(RUN);
      await finalizer.flush();

      expect(jobRepository.find).toHaveBeenCalledWith(
        { _environmentId: 'env-1', _notificationId: 'run-1' },
        FINAL_STAGE_JOB_PROJECTION,
        { limit: 1000 }
      );
      expect(stepRunV2Repository.insertManyAndWait).toHaveBeenCalledTimes(1);
    });

    it('does not read jobs when job expiry is off', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build({ enabled: false });

      await finalizer.finalizeRun(RUN);
      await finalizer.flush();

      expect(jobRepository.find).not.toHaveBeenCalled();
      expect(stepRunV2Repository.insertManyAndWait).not.toHaveBeenCalled();
    });

    it('never throws', async () => {
      const { finalizer, jobRepository, logger } = build();
      jobRepository.find.mockRejectedValue(new Error('Mongo is down'));

      await expect(finalizer.finalizeRun(RUN)).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it('leaves a waiting unsnooze job out, and confirms it once it has run', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();
      const unsnooze = (status: JobStatusEnum) =>
        job({ _id: 'unsnooze', type: StepTypeEnum.IN_APP, status, delay: 60_000, payload: { unsnooze: true } });

      await finalizer.finalizeRun({ ...RUN, jobs: [job({ _id: 'in-app' }), unsnooze(JobStatusEnum.DELAYED)] });
      await finalizer.flush();

      expect(stepRunV2Repository.insertManyAndWait.mock.calls[0][0]).toHaveLength(1);
      expect(jobRepository.pullInExpiry.mock.calls[0][1]).toEqual(['in-app']);

      await finalizer.finalizeRun({ ...RUN, jobs: [job({ _id: 'in-app' }), unsnooze(JobStatusEnum.COMPLETED)] });
      await finalizer.flush();

      const rows = stepRunV2Repository.insertManyAndWait.mock.calls[1][0];
      expect(rows.map((row: { step_run_id: string }) => row.step_run_id)).toEqual(['in-app', 'unsnooze']);
      // Its own date, set from when it fires, is never pulled in.
      expect(jobRepository.pullInExpiry.mock.calls[1][1]).toEqual(['in-app']);
    });

    it('keeps the jobs of a digest with backoff until its lookback window has passed', async () => {
      const { finalizer, jobRepository } = build();
      const digest = job({
        _id: 'digest',
        type: StepTypeEnum.DIGEST,
        createdAt: '2026-12-01T09:00:00.000Z',
        digest: { backoffAmount: 30, backoffUnit: 'days' } as never,
      });

      await finalizer.finalizeRun({ ...RUN, jobs: [digest, job({ _id: 'email' })] });
      await settle();
      await finalizer.flush();

      expect(jobRepository.setExpiry.mock.calls).toEqual([
        ['env-1', ['digest', 'email'], new Date('2026-12-31T09:00:00.000Z')],
      ]);
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
    });

    it('moves the date later when the lookback window ends after the date the run was created with', async () => {
      const { finalizer, jobRepository } = build();
      const digest = job({
        _id: 'digest',
        type: StepTypeEnum.DIGEST,
        status: JobStatusEnum.SKIPPED,
        createdAt: '2026-12-01T09:00:00.000Z',
        digest: { backoffAmount: 12, backoffUnit: 'months' } as never,
      });

      await finalizer.finalizeRun({ ...RUN, jobs: [job({ _id: 'trigger', type: StepTypeEnum.TRIGGER }), digest] });
      await settle();
      await finalizer.flush();

      const [, jobIds, expireAt] = jobRepository.setExpiry.mock.calls[0];
      expect(jobIds).toEqual(['trigger', 'digest']);
      expect(expireAt).toEqual(new Date('2027-12-01T09:00:00.000Z'));
      // About 207 days: without the hold a trigger eight months later would no longer find this digest.
      expect(expireAt.getTime()).toBeGreaterThan(new Date(FAR_DATE).getTime());
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
    });

    it('uses the final date when the lookback window ends before it', async () => {
      const { finalizer, jobRepository } = build();
      const digest = job({
        _id: 'digest',
        type: StepTypeEnum.DIGEST,
        createdAt: '2026-12-01T09:00:00.000Z',
        digest: { backoffAmount: 5, backoffUnit: 'minutes' } as never,
      });

      await finalizer.finalizeRun({ ...RUN, jobs: [digest] });
      await settle();
      await finalizer.flush();

      expect(jobRepository.setExpiry).not.toHaveBeenCalled();
      const [, jobIds, expireAt] = jobRepository.pullInExpiry.mock.calls[0];
      expect(jobIds).toEqual(['digest']);
      expect(expireAt.getTime()).toBeGreaterThanOrEqual(NOW + JOB_EXPIRY_KEEP_MS);
      expect(expireAt.getTime()).toBeLessThan(NOW + JOB_EXPIRY_KEEP_MS + JOB_EXPIRY_JITTER_MS);
    });

    it('confirms a finished unsnooze job when the jobs of its run are already deleted', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();
      // What the worker reads after an unsnooze job ran for a notification older than its run's jobs.
      jobRepository.find.mockResolvedValue([
        job({ _id: 'unsnooze', type: StepTypeEnum.IN_APP, delay: 60_000, payload: { unsnooze: true } }),
      ]);

      await finalizer.finalizeRun(RUN);
      await finalizer.flush();

      const rows = stepRunV2Repository.insertManyAndWait.mock.calls[0][0];
      expect(rows.map((row: { step_run_id: string; status: string }) => [row.step_run_id, row.status])).toEqual([
        ['unsnooze', 'completed'],
      ]);
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
      expect(jobRepository.setExpiry).not.toHaveBeenCalled();
    });

    it('confirms a finished unsnooze job while its run is still going, and nothing of the run', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();

      await finalizer.finalizeRun({
        ...RUN,
        jobs: [
          job({ _id: 'in-app', type: StepTypeEnum.IN_APP }),
          job({ _id: 'delay', type: StepTypeEnum.DELAY, status: JobStatusEnum.DELAYED }),
          job({ _id: 'unsnooze', type: StepTypeEnum.IN_APP, delay: 60_000, payload: { unsnooze: true } }),
        ],
      });
      await finalizer.flush();

      const rows = stepRunV2Repository.insertManyAndWait.mock.calls[0][0];
      expect(rows.map((row: { step_run_id: string }) => row.step_run_id)).toEqual(['unsnooze']);
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
    });

    it('writes nothing for a run that is not over and has no finished unsnooze job', async () => {
      const { finalizer, stepRunV2Repository } = build();

      await finalizer.finalizeRun({
        ...RUN,
        jobs: [
          job({ _id: 'delay', type: StepTypeEnum.DELAY, status: JobStatusEnum.DELAYED }),
          job({
            _id: 'unsnooze',
            type: StepTypeEnum.IN_APP,
            status: JobStatusEnum.DELAYED,
            delay: 60_000,
            payload: { unsnooze: true },
          }),
        ],
      });
      await finalizer.flush();

      expect(stepRunV2Repository.insertManyAndWait).not.toHaveBeenCalled();
    });
  });

  describe('runs merged into a digest', () => {
    it('finalizes them with the run of the digest that owns them', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();
      jobRepository.findBatch.mockImplementation(() =>
        asyncRows([{ _notificationId: 'run-2' }, { _notificationId: 'run-2' }, { _notificationId: 'run-3' }])
      );
      jobRepository.find.mockResolvedValue([
        job({ _id: 'r2-trigger', _notificationId: 'run-2', type: StepTypeEnum.TRIGGER }),
        job({ _id: 'r2-digest', _notificationId: 'run-2', type: StepTypeEnum.DIGEST, status: JobStatusEnum.MERGED }),
        job({ _id: 'r2-email', _notificationId: 'run-2', status: JobStatusEnum.MERGED }),
        // Promoted since, or not merged after all: one of its jobs can still run.
        job({ _id: 'r3-digest', _notificationId: 'run-3', type: StepTypeEnum.DIGEST, status: JobStatusEnum.MERGED }),
        job({ _id: 'r3-email', _notificationId: 'run-3', status: JobStatusEnum.PENDING }),
      ]);

      await finalizer.finalizeRun({
        ...RUN,
        jobs: [job({ _id: 'digest', type: StepTypeEnum.DIGEST }), job({ _id: 'email' })],
      });
      await settle();
      await finalizer.flush();

      expect(jobRepository.findBatch).toHaveBeenCalledWith(
        { _environmentId: 'env-1', _mergedDigestId: { $in: ['digest'] } },
        '_notificationId'
      );
      expect(jobRepository.find).toHaveBeenCalledWith(
        { _environmentId: 'env-1', _notificationId: { $in: ['run-2', 'run-3'] } },
        FINAL_STAGE_JOB_PROJECTION
      );

      const writtenIds = stepRunV2Repository.insertManyAndWait.mock.calls
        .flatMap(([rows]) => rows)
        .map((row: { step_run_id: string }) => row.step_run_id);
      expect(writtenIds.sort()).toEqual(['digest', 'email', 'r2-digest', 'r2-email', 'r2-trigger']);

      const pulledInIds = jobRepository.pullInExpiry.mock.calls.flatMap(([, jobIds]) => jobIds);
      expect(pulledInIds.sort()).toEqual(['digest', 'email', 'r2-digest', 'r2-email', 'r2-trigger']);
    });

    it('finalizes a merged run that was canceled with the run of the digest that owns it', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();
      // An API cancel leaves the canceled jobs pointing at the digest they were merged into.
      // Nothing is merged into the canceled digest itself, which the second round asks for.
      jobRepository.findBatch.mockImplementationOnce(() => asyncRows([{ _notificationId: 'run-2' }]));
      jobRepository.find.mockResolvedValue([
        job({ _id: 'r2-trigger', _notificationId: 'run-2', type: StepTypeEnum.TRIGGER }),
        job({ _id: 'r2-digest', _notificationId: 'run-2', type: StepTypeEnum.DIGEST, status: JobStatusEnum.CANCELED }),
        job({ _id: 'r2-email', _notificationId: 'run-2', status: JobStatusEnum.CANCELED }),
      ]);

      await finalizer.finalizeRun({
        ...RUN,
        jobs: [job({ _id: 'digest', type: StepTypeEnum.DIGEST }), job({ _id: 'email' })],
      });
      await settle();
      await finalizer.flush();

      const written = stepRunV2Repository.insertManyAndWait.mock.calls
        .flatMap(([rows]) => rows)
        .filter((row: { workflow_run_id: string }) => row.workflow_run_id === 'run-2')
        .map((row: { step_run_id: string; status: string }) => `${row.step_run_id}:${row.status}`);
      expect(written.sort()).toEqual(['r2-digest:canceled', 'r2-email:canceled', 'r2-trigger:completed']);

      const pulledInIds = jobRepository.pullInExpiry.mock.calls.flatMap(([, jobIds]) => jobIds);
      expect(pulledInIds).toEqual(expect.arrayContaining(['r2-trigger', 'r2-digest', 'r2-email']));
    });

    it('follows a merged run that owns an earlier digest of its own, once', async () => {
      const { finalizer, jobRepository } = build();
      jobRepository.findBatch
        .mockImplementationOnce(() => asyncRows([{ _notificationId: 'run-2' }]))
        .mockImplementationOnce(() => asyncRows([{ _notificationId: 'run-3' }]))
        .mockImplementation(() => asyncRows([]));
      jobRepository.find
        .mockResolvedValueOnce([
          job({ _id: 'r2-first-digest', _notificationId: 'run-2', type: StepTypeEnum.DIGEST }),
          job({ _id: 'r2-digest', _notificationId: 'run-2', type: StepTypeEnum.DIGEST, status: JobStatusEnum.MERGED }),
        ])
        .mockResolvedValueOnce([
          job({ _id: 'r3-digest', _notificationId: 'run-3', type: StepTypeEnum.DIGEST, status: JobStatusEnum.MERGED }),
        ]);

      await finalizer.finalizeRun({ ...RUN, jobs: [job({ _id: 'digest', type: StepTypeEnum.DIGEST })] });
      await settle();
      await finalizer.flush();
      await settle();

      expect(jobRepository.findBatch).toHaveBeenCalledTimes(2);
      expect(jobRepository.findBatch.mock.calls[1][0]).toEqual({
        _environmentId: 'env-1',
        _mergedDigestId: { $in: ['r2-first-digest'] },
      });
      const pulledInIds = jobRepository.pullInExpiry.mock.calls.flatMap(([, jobIds]) => jobIds);
      expect(pulledInIds.sort()).toEqual(['digest', 'r2-digest', 'r2-first-digest', 'r3-digest']);
    });
  });

  describe('batching', () => {
    it('sends the runs of one second in one insert, and one date write per environment', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();

      await finalizer.finalizeRun({ ...RUN, jobs: [job({ _id: 'a' })] });
      await finalizer.finalizeRun({ ...RUN, notificationId: 'run-2', jobs: [job({ _id: 'b' })] });
      await finalizer.finalizeRun({
        ...RUN,
        environmentId: 'env-2',
        jobs: [job({ _id: 'c', _environmentId: 'env-2' })],
      });
      await vi.advanceTimersByTimeAsync(RUN_FINALIZER_FLUSH_INTERVAL_MS);

      expect(stepRunV2Repository.insertManyAndWait).toHaveBeenCalledTimes(1);
      expect(stepRunV2Repository.insertManyAndWait.mock.calls[0][0]).toHaveLength(3);
      expect(jobRepository.pullInExpiry).toHaveBeenCalledTimes(2);
      expect(jobRepository.pullInExpiry.mock.calls.map(([environmentId, jobIds]) => [environmentId, jobIds])).toEqual([
        ['env-1', ['a', 'b']],
        ['env-2', ['c']],
      ]);
    });

    it('does not wait for the timer once enough rows are pending', async () => {
      const { finalizer, stepRunV2Repository } = build();
      const jobs = Array.from({ length: RUN_FINALIZER_FLUSH_AT_ROWS }, (_, index) => job({ _id: `job-${index}` }));

      await finalizer.finalizeRun({ ...RUN, jobs });
      await settle();

      expect(stepRunV2Repository.insertManyAndWait).toHaveBeenCalledTimes(1);
    });

    it('drops a finished run, and counts it, when too many rows wait for ClickHouse', async () => {
      const { finalizer, jobRepository, stepRunV2Repository, metricsService } = build();
      stepRunV2Repository.insertManyAndWait.mockReturnValue(new Promise(() => undefined));
      const jobs = Array.from({ length: RUN_FINALIZER_FLUSH_AT_ROWS - 1 }, (_, index) => job({ _id: `job-${index}` }));
      const runsThatFit = Math.floor(RUN_FINALIZER_MAX_PENDING_ROWS / jobs.length);

      // The first run is taken by an insert that never answers; the batch behind it fills up.
      await finalizer.finalizeRun({ ...RUN, jobs });
      await vi.advanceTimersByTimeAsync(RUN_FINALIZER_FLUSH_INTERVAL_MS);
      for (let i = 0; i < runsThatFit + 1; i += 1) {
        await finalizer.finalizeRun({ ...RUN, jobs });
      }

      expect(metricsService.recordMetric).toHaveBeenCalledWith(JOB_EXPIRY_DROPPED_METRIC, 1);
      expect(jobRepository.pullInExpiry).not.toHaveBeenCalled();
    });

    it('writes what is pending when the application shuts down', async () => {
      const { finalizer, jobRepository, stepRunV2Repository } = build();

      await finalizer.finalizeRun({ ...RUN, jobs: [job()] });
      await finalizer.beforeApplicationShutdown();

      expect(stepRunV2Repository.insertManyAndWait).toHaveBeenCalledTimes(1);
      expect(jobRepository.pullInExpiry).toHaveBeenCalledTimes(1);
    });
  });

  describe('holdRunUntil', () => {
    const waitUntil = new Date(NOW + 3 * 24 * 60 * 60 * 1000);

    it('moves the date of the whole run when a job waits past it', async () => {
      const { finalizer, jobRepository, metricsService } = build();

      await finalizer.holdRunUntil(job({ expireAt: new Date(NOW + JOB_EXPIRY_KEEP_MS).toISOString() }), waitUntil);

      expect(jobRepository.extendRunExpiry).toHaveBeenCalledTimes(1);
      const [environmentId, notificationId, expireAt] = jobRepository.extendRunExpiry.mock.calls[0];
      expect([environmentId, notificationId]).toEqual(['env-1', 'run-1']);
      expect(expireAt.getTime()).toBeGreaterThanOrEqual(waitUntil.getTime() + JOB_EXPIRY_KEEP_MS);
      expect(metricsService.recordMetric).toHaveBeenCalledWith(JOB_EXPIRY_DATE_EXTENDED_METRIC, 1);
    });

    it('writes nothing when the date already allows for the wait', async () => {
      const { finalizer, jobRepository } = build();

      await finalizer.holdRunUntil(job({ expireAt: FAR_DATE }), waitUntil);

      expect(jobRepository.extendRunExpiry).not.toHaveBeenCalled();
    });

    it('writes nothing for a job without a date', async () => {
      const { finalizer, jobRepository } = build();

      await finalizer.holdRunUntil(job({ expireAt: undefined }), waitUntil);

      expect(jobRepository.extendRunExpiry).not.toHaveBeenCalled();
    });

    it('rejects when the date cannot be moved, so the caller does not queue the wait', async () => {
      const { finalizer, jobRepository, logger } = build();
      jobRepository.extendRunExpiry.mockRejectedValue(new Error('Mongo is down'));

      await expect(finalizer.holdRunUntil(job({ expireAt: new Date(NOW).toISOString() }), waitUntil)).rejects.toThrow(
        'Mongo is down'
      );
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
