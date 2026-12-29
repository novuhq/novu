import { Novu } from '@novu/api';
import { ClickHouseService, PinoLogger, StepRunV2Repository } from '@novu/application-generic';
import {
  JobEntity,
  JobRepository,
  JobStatusEnum,
  MessageRepository,
  NotificationTemplateEntity,
  SubscriberEntity,
} from '@novu/dal';
import { DelayTypeEnum, DigestTypeEnum, DigestUnitEnum, StepTypeEnum } from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import axios from 'axios';
import { expect } from 'chai';
import { subDays } from 'date-fns';
import { initNovuClassSdk } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';
import { pollForJobStatusChange } from './utils/poll-for-job-status-change.util';
import { sleep } from './utils/sleep.util';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A final date is 7 days plus up to a day of jitter away. */
const FINAL_DATE_MAX_MS = 8 * DAY_MS;
/** A workflow with one delay or digest step is created 200 days further out. */
const FAR_DATE_MIN_MS = 207 * DAY_MS;

/*
 * Runs against a worker started with IS_JOB_EXPIRY_ENABLED=true (see apps/worker/src/.env.test) and ClickHouse.
 * Mongo's TTL thread plays no part here, since every date is at least 7 days away: the tests move a clock
 * forward themselves and delete the jobs whose `expireAt` has passed by then, as the TTL index would.
 */
describe('Job expiry #novu-v2', () => {
  let session: UserSession;
  let subscriber: SubscriberEntity;
  let novuClient: Novu;
  const jobRepository = new JobRepository();
  const messageRepository = new MessageRepository();
  const clickHouseService = new ClickHouseService();
  let stepRunV2Repository: StepRunV2Repository;

  before(async () => {
    await clickHouseService.init();
    const logger = { setContext: () => undefined, error: () => undefined } as unknown as PinoLogger;
    stepRunV2Repository = new StepRunV2Repository(clickHouseService, logger);
    await stepRunV2Repository.onModuleInit();
  });

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    subscriber = await subscriberService.createSubscriber();
    novuClient = initNovuClassSdk(session);
  });

  async function trigger(template: NotificationTemplateEntity, payload: Record<string, unknown> = {}) {
    const { result } = await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: [subscriber.subscriberId],
      payload,
    });

    return result.transactionId as string;
  }

  function findJobs(transactionIds: string[]): Promise<JobEntity[]> {
    return jobRepository.find({
      _environmentId: session.environment._id,
      transactionId: { $in: transactionIds },
    });
  }

  async function waitForJob(transactionId: string, type: StepTypeEnum, status: JobStatusEnum) {
    const job = await pollForJobStatusChange({
      jobRepository,
      query: { _environmentId: session.environment._id, transactionId, type },
      until: (jobs) => jobs.every((job) => job.status === status),
      timeout: 20000,
    });
    expect(job?.status, `${type} job`).to.equal(status);
  }

  async function waitForJobs(
    transactionIds: string[],
    isReady: (jobs: JobEntity[]) => boolean,
    timeoutMs = 20000
  ): Promise<JobEntity[]> {
    const deadline = Date.now() + timeoutMs;
    let jobs: JobEntity[] = [];

    while (Date.now() < deadline) {
      jobs = await findJobs(transactionIds);
      if (jobs.length > 0 && isReady(jobs)) {
        return jobs;
      }

      await sleep(200);
    }

    throw new Error(
      `Jobs not ready: ${JSON.stringify(jobs.map((job) => [job.transactionId, job.type, job.status, job.expireAt]))}`
    );
  }

  const msUntil = (job: JobEntity) => new Date(job.expireAt as string).getTime() - Date.now();
  const haveFinalDates = (jobs: JobEntity[]) => jobs.every((job) => job.expireAt && msUntil(job) <= FINAL_DATE_MAX_MS);

  function expectFarDates(jobs: JobEntity[]) {
    for (const job of jobs) {
      expect(msUntil(job), `${job.type} job`).to.be.greaterThan(FAR_DATE_MIN_MS - DAY_MS);
    }
  }

  /** Moves the clock: deletes the environment's jobs whose date has passed by then, as the TTL index would. */
  async function expireJobsAfter(ms: number): Promise<number> {
    const { deletedCount } = await jobRepository.delete({
      _environmentId: session.environment._id,
      expireAt: { $lte: new Date(Date.now() + ms).toISOString() },
    } as never);

    return deletedCount;
  }

  /** The latest status step_runs_v2 holds for each job of the runs, read after the jobs are gone from Mongo. */
  async function expectFinalStatusesInClickHouse(jobs: JobEntity[]) {
    const expected = Object.fromEntries(jobs.map((job) => [String(job._id), job.status]));
    const workflowRunIds = Array.from(new Set(jobs.map((job) => String(job._notificationId))));
    let actual: Record<string, string> = {};
    const deadline = Date.now() + 10000;

    while (Date.now() < deadline) {
      const rows = await stepRunV2Repository.findByWorkflowRunIds({
        environmentId: session.environment._id,
        workflowRunIds,
        oldestRunCreatedAt: subDays(new Date(), 1),
        limit: 1000,
      });
      actual = Object.fromEntries(rows.map((row) => [row.step_run_id, row.status]));
      if (Object.entries(expected).every(([jobId, status]) => actual[jobId] === status)) {
        return;
      }

      await sleep(250);
    }

    expect(actual).to.deep.equal(expected);
  }

  async function cancelEvent(transactionId: string) {
    await axios.delete(`${session.serverUrl}/v1/events/trigger/${transactionId}`, {
      headers: { authorization: `ApiKey ${session.apiKey}` },
    });
  }

  function digestWorkflow(amount: number) {
    return session.createTemplate({
      steps: [
        {
          type: StepTypeEnum.DIGEST,
          content: '',
          metadata: { unit: DigestUnitEnum.SECONDS, amount, type: DigestTypeEnum.REGULAR },
        },
        { type: StepTypeEnum.IN_APP, content: 'Events: {{step.events.length}}' as string },
      ],
    });
  }

  async function findInAppContents(template: NotificationTemplateEntity): Promise<string[]> {
    const messages = await messageRepository.find({
      _environmentId: session.environment._id,
      _subscriberId: subscriber._id,
      _templateId: template._id,
    });

    return messages.map((message) => String(message.content));
  }

  it('creates the jobs of a workflow without waits with their final date, and never writes it again', async () => {
    const template = await session.createTemplate({
      steps: [
        { type: StepTypeEnum.IN_APP, content: 'No wait' },
        { type: StepTypeEnum.IN_APP, content: 'No wait either' },
      ],
    });
    const triggeredAt = Date.now();

    const transactionId = await trigger(template);
    await session.waitForJobCompletion(template._id);

    const jobs = await findJobs([transactionId]);
    expect(jobs.map((job) => job.status)).to.eql(Array(3).fill(JobStatusEnum.COMPLETED));
    expect(new Set(jobs.map((job) => job.expireAt)).size, 'one date for the run').to.equal(1);
    const expireAt = new Date(jobs[0].expireAt as string).getTime();
    expect(expireAt).to.be.at.least(triggeredAt + 7 * DAY_MS);
    expect(expireAt).to.be.below(Date.now() + FINAL_DATE_MAX_MS);

    // The final stage confirms the statuses in ClickHouse and leaves the date as it is.
    await sleep(2500);
    const jobsAfterFinalStage = await findJobs([transactionId]);
    expect(jobsAfterFinalStage.map((job) => job.expireAt)).to.eql(jobs.map((job) => job.expireAt));
    expect(jobsAfterFinalStage.map((job) => job.updatedAt)).to.eql(jobs.map((job) => job.updatedAt));

    expect(await expireJobsAfter(6 * DAY_MS)).to.equal(0);
    expect(await expireJobsAfter(9 * DAY_MS)).to.equal(3);
    await expectFinalStatusesInClickHouse(jobs);
  });

  it('keeps the jobs of a delayed run while it waits, and dates them 7 days out once it has ended', async () => {
    const template = await session.createTemplate({
      steps: [
        {
          type: StepTypeEnum.DELAY,
          content: '',
          metadata: { unit: DigestUnitEnum.SECONDS, amount: 4, type: DelayTypeEnum.REGULAR },
        },
        { type: StepTypeEnum.IN_APP, content: 'After the delay' },
      ],
    });

    const transactionId = await trigger(template);
    await waitForJob(transactionId, StepTypeEnum.DELAY, JobStatusEnum.DELAYED);

    const waitingJobs = await findJobs([transactionId]);
    expect(waitingJobs).to.have.length(3);
    expectFarDates(waitingJobs);
    // The run is far from over: a clock half a year ahead deletes nothing of it.
    expect(await expireJobsAfter(180 * DAY_MS)).to.equal(0);

    await session.fastForwardToJobCompletion(template._id);
    const finishedJobs = await waitForJobs(
      [transactionId],
      (jobs) => jobs.every((job) => job.status === JobStatusEnum.COMPLETED) && haveFinalDates(jobs)
    );
    expect(finishedJobs).to.have.length(3);
    for (const job of finishedJobs) {
      expect(msUntil(job), `${job.type} job`).to.be.greaterThan(7 * DAY_MS - 60_000);
    }

    expect(await expireJobsAfter(6 * DAY_MS)).to.equal(0);
    expect(await expireJobsAfter(9 * DAY_MS)).to.equal(3);
    await expectFinalStatusesInClickHouse(finishedJobs);
  });

  it('keeps the runs merged into a digest until the digest run has ended, then dates them all', async () => {
    const template = await digestWorkflow(5);

    const transactionIds: string[] = [];
    for (const expectedStatus of [JobStatusEnum.DELAYED, JobStatusEnum.MERGED, JobStatusEnum.MERGED]) {
      const transactionId = await trigger(template);
      await waitForJob(transactionId, StepTypeEnum.DIGEST, expectedStatus);
      transactionIds.push(transactionId);
    }

    const waitingJobs = await findJobs(transactionIds);
    expect(waitingJobs).to.have.length(9);
    expectFarDates(waitingJobs);
    expect(await expireJobsAfter(180 * DAY_MS)).to.equal(0);

    // The merged runs never finish on their own: they are dated with the run of the digest that owns them.
    await session.fastForwardToJobCompletion(template._id);
    const finishedJobs = await waitForJobs(transactionIds, haveFinalDates);
    expect(finishedJobs).to.have.length(9);
    expect(await findInAppContents(template)).to.eql(['Events: 3']);
    const statusesByRun = transactionIds.map((transactionId) =>
      finishedJobs
        .filter((job) => job.transactionId === transactionId)
        .map((job) => `${job.type}:${job.status}`)
        .sort()
    );
    expect(statusesByRun).to.eql([
      ['digest:completed', 'in_app:completed', 'trigger:completed'],
      ['digest:merged', 'in_app:merged', 'trigger:completed'],
      ['digest:merged', 'in_app:merged', 'trigger:completed'],
    ]);

    expect(await expireJobsAfter(9 * DAY_MS)).to.equal(9);
    await expectFinalStatusesInClickHouse(finishedJobs);
  });

  it('keeps a digest with backoff until its lookback window has passed, also past the date it was created with', async () => {
    const template = await session.createTemplate({
      steps: [
        {
          type: StepTypeEnum.DIGEST,
          content: '',
          metadata: {
            unit: DigestUnitEnum.SECONDS,
            amount: 1,
            type: DigestTypeEnum.BACKOFF,
            backoffUnit: DigestUnitEnum.MONTHS,
            backoffAmount: 12,
          },
        },
        { type: StepTypeEnum.IN_APP, content: 'Sent at once: nothing to look back at' },
      ],
    });

    const transactionId = await trigger(template);
    await waitForJob(transactionId, StepTypeEnum.IN_APP, JobStatusEnum.COMPLETED);

    /*
     * The run is over, but a trigger at any time in the next 12 months looks for this digest job to decide whether
     * to digest. Created with about 207 days, the jobs are moved later, to the end of that window.
     */
    const heldJobs = await waitForJobs([transactionId], (jobs) => jobs.every((job) => msUntil(job) > 300 * DAY_MS));
    expect(heldJobs.map((job) => `${job.type}:${job.status}`).sort()).to.eql([
      'digest:skipped',
      'in_app:completed',
      'trigger:completed',
    ]);
    for (const job of heldJobs) {
      expect(msUntil(job), `${job.type} job`).to.be.within(364 * DAY_MS, 367 * DAY_MS);
    }

    expect(await expireJobsAfter(300 * DAY_MS)).to.equal(0);

    // Found by the lookback, so the second trigger is digested instead of sent at once.
    const secondTransactionId = await trigger(template);
    await waitForJob(secondTransactionId, StepTypeEnum.DIGEST, JobStatusEnum.COMPLETED);
  });

  it('keeps a canceled digest owner until its timer fires, so the promoted follower still runs', async () => {
    const template = await digestWorkflow(12);

    const transactionIds: string[] = [];
    for (const expectedStatus of [JobStatusEnum.DELAYED, JobStatusEnum.MERGED, JobStatusEnum.MERGED]) {
      const transactionId = await trigger(template);
      await waitForJob(transactionId, StepTypeEnum.DIGEST, expectedStatus);
      transactionIds.push(transactionId);
    }
    const [ownerTransactionId, followerTransactionId] = transactionIds;

    await cancelEvent(ownerTransactionId);
    await waitForJob(ownerTransactionId, StepTypeEnum.DIGEST, JobStatusEnum.CANCELED);
    await waitForJob(followerTransactionId, StepTypeEnum.DIGEST, JobStatusEnum.DELAYED);

    /*
     * Every job of the canceled run is finished, but its timer is still in the queue and the worker reads the
     * canceled digest job when it fires, to hand the digest to the follower. So the run is not over yet.
     */
    await sleep(2500);
    const ownerJobs = await findJobs([ownerTransactionId]);
    expect(ownerJobs.filter((job) => job.type !== StepTypeEnum.TRIGGER).map((job) => job.status)).to.eql([
      JobStatusEnum.CANCELED,
      JobStatusEnum.CANCELED,
    ]);
    expectFarDates(ownerJobs);
    expect(await expireJobsAfter(180 * DAY_MS)).to.equal(0);

    await session.fastForwardToJobCompletion(template._id);
    const finishedJobs = await waitForJobs(transactionIds, haveFinalDates, 30000);
    expect(finishedJobs).to.have.length(9);
    // The follower ran with its own event and the one merged into it.
    expect(await findInAppContents(template)).to.eql(['Events: 2']);

    expect(await expireJobsAfter(9 * DAY_MS)).to.equal(9);
    await expectFinalStatusesInClickHouse(finishedJobs);
  });
});
