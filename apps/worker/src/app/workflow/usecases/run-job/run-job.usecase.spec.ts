import {
  CacheService,
  getEffectiveJobPayload,
  PinoLogger,
  StepTemplateHydrationStatus,
  StorageHelperService,
  StorageService,
  TriggerAttachmentsService,
  WEBHOOK_FILTER_REQUEST_FAILED_DATA,
  WorkflowRunStatusEnum,
} from '@novu/application-generic';
import { JobEntity, JobStatusEnum, SubscriberEntity } from '@novu/dal';
import { DeliveryLifecycleStatusEnum, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { PartialNotificationEntity } from '../add-job/add-job.command';
import { CancelPendingSteps } from '../cancel-pending-steps';
import { SendMessageStatus } from '../send-message/send-message-type.usecase';
import { RunJobCommand } from './run-job.command';
import { RunJob } from './run-job.usecase';

/**
 * Structural view of the collaborators `tryQueueNextJobs` touches, so the
 * cleanup ordering can be asserted without booting the full DI graph.
 */
type RunJobTestDouble = {
  tryQueueNextJobs: (
    job: JobEntity,
    notification?: PartialNotificationEntity | null,
    hasCurrentJobError?: boolean
  ) => Promise<void>;
  jobRepository: {
    claimNextChildAsQueued: sinon.SinonStub;
    findOneAndUpdate: sinon.SinonStub;
    findOne: sinon.SinonStub;
    cancelPendingJobs: sinon.SinonStub;
  };
  stepRunV2Writer: { write: sinon.SinonStub; writeByIds: sinon.SinonStub };
  addJobUsecase: { execute: sinon.SinonStub };
  setJobAsFailed: { execute: sinon.SinonStub };
  triggerAttachmentsService: TriggerAttachmentsService;
  workflowRunService: { updateDeliveryLifecycle: sinon.SinonStub };
  createExecutionDetails: { execute: sinon.SinonStub };
  cancelPendingSteps: CancelPendingSteps;
  filterRunIfDone: { execute: sinon.SinonStub };
  runFinalizer: { finalizeRun: sinon.SinonStub; holdRunUntil: sinon.SinonStub };
  logger: { debug: sinon.SinonStub; warn: sinon.SinonStub; error: sinon.SinonStub };
};

const ATTACHMENT_STORAGE_PATH = 'organization-id/environment-id/random-id/attachment.pdf';
const PDF_BYTES = Buffer.from('%PDF-1.7 pdf-bytes');

function buildUsecase(sandbox: sinon.SinonSandbox): RunJobTestDouble {
  const usecase = Object.create(RunJob.prototype) as RunJobTestDouble;
  usecase.jobRepository = {
    claimNextChildAsQueued: sandbox.stub(),
    findOneAndUpdate: sandbox.stub().callsFake(async (query: Partial<JobEntity>) => query),
    findOne: sandbox.stub().resolves(null),
    cancelPendingJobs: sandbox.stub().resolves([]),
  };
  /*
   * Must be stubbed: `tryQueueNextJobs` calls it right after claiming a child, and a
   * TypeError there lands in the loop's catch, which re-claims the same child forever.
   */
  usecase.stepRunV2Writer = { write: sandbox.stub(), writeByIds: sandbox.stub() };
  usecase.addJobUsecase = { execute: sandbox.stub() };
  usecase.setJobAsFailed = { execute: sandbox.stub().resolves() };
  usecase.workflowRunService = { updateDeliveryLifecycle: sandbox.stub().resolves() };
  usecase.createExecutionDetails = { execute: sandbox.stub().resolves() };
  usecase.filterRunIfDone = { execute: sandbox.stub().resolves() };
  usecase.runFinalizer = { finalizeRun: sandbox.stub().resolves(), holdRunUntil: sandbox.stub().resolves() };
  usecase.logger = { debug: sandbox.stub(), warn: sandbox.stub(), error: sandbox.stub() };
  usecase.cancelPendingSteps = new CancelPendingSteps(
    usecase.jobRepository as never,
    usecase.stepRunV2Writer as never,
    usecase.createExecutionDetails as never,
    { setContext: sandbox.stub(), error: usecase.logger.error } as never
  );

  return usecase;
}

/** The attachment as the API persists it: uploaded to storage, `file` stripped. */
function buildStoredAttachment() {
  return { storagePath: ATTACHMENT_STORAGE_PATH, mime: 'application/pdf', name: 'attachment.pdf' };
}

function buildNotification(id = 'notification-id'): PartialNotificationEntity {
  return {
    _id: id,
    payload: { attachments: [buildStoredAttachment()] },
  } as unknown as PartialNotificationEntity;
}

function buildJob(overrides: Partial<JobEntity> = {}): JobEntity {
  return {
    _id: 'job-id',
    _environmentId: 'environment-id',
    _organizationId: 'organization-id',
    _subscriberId: 'subscriber-id',
    _notificationId: 'notification-id',
    _templateId: 'template-id',
    _userId: 'user-id',
    subscriberId: 'subscriber-id',
    identifier: 'workflow-identifier',
    type: StepTypeEnum.TRIGGER,
    transactionId: 'transaction-id',
    step: { _id: 'step-id' },
    ...overrides,
  } as unknown as JobEntity;
}

describe('RunJob - attachment cleanup ordering', () => {
  let sandbox: sinon.SinonSandbox;
  let usecase: RunJobTestDouble;
  let releaseReader: sinon.SinonStub;
  let notification: PartialNotificationEntity;
  let triggerJob: JobEntity;

  function expectReleased() {
    sinon.assert.calledOnceWithExactly(
      releaseReader,
      {
        organizationId: 'organization-id',
        environmentId: 'environment-id',
        transactionId: 'transaction-id',
        attachments: notification.payload.attachments,
      },
      'subscriber-id'
    );
  }

  beforeEach(() => {
    sandbox = sinon.createSandbox();

    usecase = buildUsecase(sandbox);
    releaseReader = sandbox.stub().resolves();
    usecase.triggerAttachmentsService = { releaseReader } as unknown as TriggerAttachmentsService;

    notification = buildNotification();
    // Payload-dedup: the executed job shares the notification's payload object,
    // onto which `getAttachments` hydrated the downloaded file.
    notification.payload.attachments[0].file = PDF_BYTES;
    triggerJob = buildJob({ payload: notification.payload });
  });

  afterEach(() => {
    sandbox.restore();
  });

  it('keeps the attachments while a next job is still queued', async () => {
    const emailJob = buildJob({ _id: 'email-job-id', type: StepTypeEnum.EMAIL, payload: undefined });
    usecase.jobRepository.claimNextChildAsQueued.resolves(emailJob);
    usecase.addJobUsecase.execute.resolves({
      workflowStatus: WorkflowRunStatusEnum.PROCESSING,
      deliveryLifecycleStatus: null,
    });

    await usecase.tryQueueNextJobs(triggerJob, notification);

    sinon.assert.notCalled(releaseReader);
  });

  it('releases the attachments once the chain has no next job', async () => {
    usecase.jobRepository.claimNextChildAsQueued.resolves(null);

    await usecase.tryQueueNextJobs(triggerJob, notification);

    expectReleased();
  });

  it('keeps the attachments when the finished job errored, so its retries still find them', async () => {
    usecase.jobRepository.claimNextChildAsQueued.resolves(null);

    await usecase.tryQueueNextJobs(triggerJob, notification, true);

    sinon.assert.notCalled(releaseReader);
  });

  it('leaves the completed state untouched when the attachment cleanup fails', async () => {
    usecase.jobRepository.claimNextChildAsQueued.resolves(null);
    releaseReader.rejects(new Error('storage is unavailable'));

    await usecase.tryQueueNextJobs(triggerJob, notification);

    // A second call would emit a duplicate completion trace for the same run.
    sinon.assert.calledOnce(usecase.workflowRunService.updateDeliveryLifecycle);
    sinon.assert.calledOnce(usecase.logger.warn);
  });

  it('does not write the resolved payload back onto a payload-dedup job', async () => {
    const dedupJob = buildJob({ payload: undefined });
    usecase.jobRepository.claimNextChildAsQueued.resolves(null);

    await usecase.tryQueueNextJobs(dedupJob, notification);

    expectReleased();
    expect(dedupJob.payload).to.equal(undefined);
  });

  it('releases the attachments when a failing child halts the workflow', async () => {
    const haltingJob = buildJob({
      _id: 'email-job-id',
      type: StepTypeEnum.EMAIL,
      payload: undefined,
      step: { _id: 'step-id', shouldStopOnFail: true },
    } as unknown as Partial<JobEntity>);
    usecase.jobRepository.claimNextChildAsQueued.resolves(haltingJob);
    usecase.addJobUsecase.execute.rejects(new Error('failed to add the job'));

    await usecase.tryQueueNextJobs(triggerJob, notification);

    sinon.assert.calledOnce(usecase.jobRepository.cancelPendingJobs);
    expectReleased();
  });

  it('keeps the attachments when a failing child will be retried', async () => {
    const retryingJob = buildJob({
      _id: 'email-job-id',
      type: StepTypeEnum.EMAIL,
      payload: undefined,
      step: { _id: 'step-id', shouldStopOnFail: true },
    } as unknown as Partial<JobEntity>);
    usecase.jobRepository.claimNextChildAsQueued.resolves(retryingJob);
    usecase.addJobUsecase.execute.rejects(new Error(WEBHOOK_FILTER_REQUEST_FAILED_DATA));

    await usecase.tryQueueNextJobs(triggerJob, notification);

    sinon.assert.notCalled(usecase.jobRepository.cancelPendingJobs);
    sinon.assert.notCalled(releaseReader);
  });

  it('releases the executed job attachments when the chain ends on a skipped step', async () => {
    const skippedJob = buildJob({ _id: 'digest-job-id', type: StepTypeEnum.DIGEST, payload: undefined });
    usecase.jobRepository.claimNextChildAsQueued.onFirstCall().resolves(skippedJob).onSecondCall().resolves(null);
    usecase.addJobUsecase.execute.resolves({
      workflowStatus: null,
      deliveryLifecycleStatus: null,
      stepStatus: JobStatusEnum.SKIPPED,
    });

    await usecase.tryQueueNextJobs(triggerJob, notification);

    expectReleased();
  });
});

/** In-memory stand-in for S3, so the ordering can be replayed without object storage. */
class InMemoryStorageService {
  private readonly files = new Map<string, Buffer>();

  async uploadFile(key: string, file: Buffer): Promise<void> {
    this.files.set(key, file);
  }

  async getFile(key: string): Promise<Buffer> {
    const file = this.files.get(key);
    if (!file) {
      // StorageHelperService recognises a missing object by error name.
      const error = new Error(`File ${key} does not exist`);
      error.name = 'NonExistingFileError';
      throw error;
    }

    return file;
  }

  async deleteFile(key: string): Promise<void> {
    this.files.delete(key);
  }

  has(key: string): boolean {
    return this.files.has(key);
  }
}

/** In-memory stand-in for the Redis counter script and the release markers. */
class InMemoryCacheService {
  private readonly counters = new Map<string, number>();
  private readonly markers = new Set<string>();

  async eval(_script: string, [key]: string[], [delta]: number[]): Promise<number> {
    const count = (this.counters.get(key) ?? 0) + delta;
    this.counters.set(key, count);

    return count;
  }

  async setIfNotExist(key: string): Promise<string | null> {
    if (this.markers.has(key)) {
      return null;
    }
    this.markers.add(key);

    return 'OK';
  }
}

describe('RunJob - attachment lifecycle across subscriber chains', () => {
  let sandbox: sinon.SinonSandbox;
  let storage: InMemoryStorageService;
  let storageHelperService: StorageHelperService;
  let triggerAttachmentsService: TriggerAttachmentsService;
  let usecase: RunJobTestDouble;

  const triggerRef = {
    organizationId: 'organization-id',
    environmentId: 'environment-id',
    transactionId: 'transaction-id',
    attachments: [buildStoredAttachment()],
  };

  /** Replays one subscriber's trigger -> email chain and returns what its email step read. */
  async function runSubscriberChain(
    subscriberId: string,
    notificationId = `notification-${subscriberId}`
  ): Promise<Buffer | null | undefined> {
    const notification = buildNotification(notificationId);
    const jobDefaults = { subscriberId, _notificationId: notification._id, payload: undefined };
    const triggerJob = buildJob({ ...jobDefaults, _id: `trigger-${notificationId}` });
    const emailJob = buildJob({ ...jobDefaults, _id: `email-${notificationId}`, type: StepTypeEnum.EMAIL });

    // Trigger step runs: resolves its payload from the notification and hydrates the file.
    triggerJob.payload = getEffectiveJobPayload(triggerJob, notification);
    await storageHelperService.getAttachments(triggerJob.payload.attachments);

    // ...then queues the email step.
    usecase.jobRepository.claimNextChildAsQueued.resolves(emailJob);
    usecase.addJobUsecase.execute.resolves({
      workflowStatus: WorkflowRunStatusEnum.PROCESSING,
      deliveryLifecycleStatus: null,
    });
    await usecase.tryQueueNextJobs(triggerJob, notification);

    // Email step runs and reads the file it is supposed to send.
    emailJob.payload = getEffectiveJobPayload(emailJob, notification);
    await storageHelperService.getAttachments(emailJob.payload.attachments);
    const sentFile = emailJob.payload.attachments[0].file;

    // Email step has no child, so the chain ends.
    usecase.jobRepository.claimNextChildAsQueued.resolves(null);
    await usecase.tryQueueNextJobs(emailJob, notification);

    return sentFile;
  }

  beforeEach(async () => {
    sandbox = sinon.createSandbox();
    storage = new InMemoryStorageService();
    await storage.uploadFile(ATTACHMENT_STORAGE_PATH, PDF_BYTES);

    storageHelperService = new StorageHelperService(storage as unknown as StorageService);
    triggerAttachmentsService = new TriggerAttachmentsService(
      new InMemoryCacheService() as unknown as CacheService,
      storage as unknown as StorageService,
      { setContext: sandbox.stub(), warn: sandbox.stub() } as unknown as PinoLogger
    );
    usecase = buildUsecase(sandbox);
    usecase.triggerAttachmentsService = triggerAttachmentsService;
  });

  afterEach(() => {
    sandbox.restore();
  });

  it('keeps the file for the email step of a single subscriber and removes it when the chain ends', async () => {
    await triggerAttachmentsService.addReaders(triggerRef, 1);

    expect(await runSubscriberChain('subscriber-a')).to.deep.equal(PDF_BYTES);
    expect(storage.has(ATTACHMENT_STORAGE_PATH)).to.equal(false);
  });

  it('delivers the shared file to every subscriber of a topic and removes it after the last chain', async () => {
    await triggerAttachmentsService.addReaders(triggerRef, 2);

    expect(await runSubscriberChain('subscriber-a')).to.deep.equal(PDF_BYTES);
    expect(storage.has(ATTACHMENT_STORAGE_PATH)).to.equal(true);

    expect(await runSubscriberChain('subscriber-b')).to.deep.equal(PDF_BYTES);
    expect(storage.has(ATTACHMENT_STORAGE_PATH)).to.equal(false);
  });

  it('counts a subscriber once when a redelivered message created a second chain for it', async () => {
    await triggerAttachmentsService.addReaders(triggerRef, 2);

    // Subscriber A's queue message was delivered twice, so it has two chains with their own notifications.
    expect(await runSubscriberChain('subscriber-a', 'notification-a-1')).to.deep.equal(PDF_BYTES);
    expect(await runSubscriberChain('subscriber-a', 'notification-a-2')).to.deep.equal(PDF_BYTES);
    expect(storage.has(ATTACHMENT_STORAGE_PATH)).to.equal(true);

    expect(await runSubscriberChain('subscriber-b')).to.deep.equal(PDF_BYTES);
    expect(storage.has(ATTACHMENT_STORAGE_PATH)).to.equal(false);
  });

  it('keeps the file when the first chain finishes before the fan-out has enqueued everyone', async () => {
    expect(await runSubscriberChain('subscriber-a')).to.deep.equal(PDF_BYTES);
    expect(storage.has(ATTACHMENT_STORAGE_PATH)).to.equal(true);

    await triggerAttachmentsService.addReaders(triggerRef, 2);

    expect(await runSubscriberChain('subscriber-b')).to.deep.equal(PDF_BYTES);
    expect(storage.has(ATTACHMENT_STORAGE_PATH)).to.equal(false);
  });
});

describe('RunJob - extend to subscriber schedule', () => {
  type ScheduleTestDouble = {
    shouldExtendToSubscriberSchedule: (
      job: JobEntity,
      critical: boolean,
      subscriber: SubscriberEntity | null
    ) => Promise<boolean>;
    executeBridgeJob: { execute: sinon.SinonStub };
  };

  let sandbox: sinon.SinonSandbox;
  let usecase: ScheduleTestDouble;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    usecase = Object.create(RunJob.prototype) as ScheduleTestDouble;
    usecase.executeBridgeJob = {
      execute: sandbox.stub().resolves({ outputs: { extendToSchedule: true } }),
    };
  });

  afterEach(() => {
    sandbox.restore();
  });

  it('sends the job payload and subscriber to the bridge, so payload validation passes', async () => {
    const payload = { name: 'Novu' };
    const subscriber = { _id: 'subscriber-id', subscriberId: 'subscriber-id' } as SubscriberEntity;
    const delayJob = buildJob({ type: StepTypeEnum.DELAY, payload });

    const extend = await usecase.shouldExtendToSubscriberSchedule(delayJob, false, subscriber);

    expect(extend).to.equal(true);
    sinon.assert.calledOnce(usecase.executeBridgeJob.execute);
    const { variables } = usecase.executeBridgeJob.execute.firstCall.args[0];
    expect(variables.payload).to.equal(payload);
    expect(variables.subscriber).to.equal(subscriber);
  });

  it('leaves the subscriber out when it was not found', async () => {
    const digestJob = buildJob({ type: StepTypeEnum.DIGEST, payload: { name: 'Novu' } });

    await usecase.shouldExtendToSubscriberSchedule(digestJob, false, null);

    const { variables } = usecase.executeBridgeJob.execute.firstCall.args[0];
    expect(variables).to.not.have.property('subscriber');
  });

  it('does not call the bridge for a critical workflow', async () => {
    const delayJob = buildJob({ type: StepTypeEnum.DELAY, payload: { name: 'Novu' } });

    const extend = await usecase.shouldExtendToSubscriberSchedule(delayJob, true, null);

    expect(extend).to.equal(false);
    sinon.assert.notCalled(usecase.executeBridgeJob.execute);
  });
});

const SENSITIVE_FIELDS = ['loginLink'];
const RUN = { notificationId: 'notification-id', environmentId: 'environment-id', organizationId: 'organization-id' };

/** The collaborators `execute` touches for a trigger job that SendMessage handles, so a whole step can be replayed. */
type RunJobExecuteTestDouble = RunJobTestDouble & {
  execute: (command: RunJobCommand) => Promise<JobEntity | undefined>;
  jobRepository: RunJobTestDouble['jobRepository'] & {
    claimAsRunning: sinon.SinonStub;
    renewRunningClaim: sinon.SinonStub;
    updateStatus: sinon.SinonStub;
  };
  notificationRepository: { findOne: sinon.SinonStub };
  notificationPayloadService: { prepareJobExecutionPayload: sinon.SinonStub };
  stepTemplateHydrationService: { hydrateJobStep: sinon.SinonStub };
  getSubscriberSchedule: { getSubscriberGlobalPreference: sinon.SinonStub };
  subscriberRepository: { findOne: sinon.SinonStub };
  storageHelperService: { getAttachments: sinon.SinonStub };
  sendMessage: { execute: sinon.SinonStub };
  logger: RunJobTestDouble['logger'] & { assign: sinon.SinonStub; info: sinon.SinonStub; trace: sinon.SinonStub };
};

function buildExecuteUsecase(
  sandbox: sinon.SinonSandbox,
  job: JobEntity,
  notification: PartialNotificationEntity
): RunJobExecuteTestDouble {
  const usecase = buildUsecase(sandbox) as RunJobExecuteTestDouble;
  usecase.jobRepository.claimAsRunning = sandbox.stub().resolves(job);
  usecase.jobRepository.renewRunningClaim = sandbox.stub().resolves();
  usecase.jobRepository.updateStatus = sandbox
    .stub()
    .callsFake(async (_environmentId: string, _id: string, status: JobStatusEnum) => ({ ...job, status }));
  usecase.jobRepository.claimNextChildAsQueued.resolves(null);
  usecase.notificationRepository = { findOne: sandbox.stub().resolves(notification) };
  usecase.notificationPayloadService = {
    prepareJobExecutionPayload: sandbox.stub().callsFake(async (preparedJob: JobEntity) => {
      preparedJob.payload = getEffectiveJobPayload(preparedJob, notification);

      return { isPayloadDedupEnabled: false, digestEvents: undefined };
    }),
  };
  usecase.stepTemplateHydrationService = {
    hydrateJobStep: sandbox.stub().resolves(StepTemplateHydrationStatus.SKIPPED),
  };
  usecase.getSubscriberSchedule = { getSubscriberGlobalPreference: sandbox.stub().resolves(null) };
  usecase.subscriberRepository = { findOne: sandbox.stub().resolves(null) };
  usecase.storageHelperService = { getAttachments: sandbox.stub().resolves() };
  usecase.sendMessage = { execute: sandbox.stub().resolves({ status: SendMessageStatus.SUCCESS }) };
  usecase.triggerAttachmentsService = {
    releaseReader: sandbox.stub().resolves(),
  } as unknown as TriggerAttachmentsService;
  usecase.logger = { ...usecase.logger, assign: sandbox.stub(), info: sandbox.stub(), trace: sandbox.stub() };

  return usecase;
}

function buildRunCommand(job: JobEntity): RunJobCommand {
  return {
    jobId: job._id,
    environmentId: job._environmentId,
    organizationId: job._organizationId,
    userId: job._userId,
    job,
  } as RunJobCommand;
}

describe('RunJob - sensitive fields', () => {
  let sandbox: sinon.SinonSandbox;
  let notification: PartialNotificationEntity;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    notification = {
      ...buildNotification(),
      payload: { loginLink: 'https://novu.co/login?token=abc' },
      sensitiveFields: SENSITIVE_FIELDS,
    };
  });

  afterEach(() => {
    sandbox.restore();
  });

  /** A stateless job, so no workflow is read. */
  function buildStepJob(overrides: Partial<JobEntity> = {}): JobEntity {
    return buildJob({ payload: undefined, _templateId: undefined, ...overrides });
  }

  it("hands the run's sensitive fields to the step on the in-memory job", async () => {
    const job = buildStepJob();
    const usecase = buildExecuteUsecase(sandbox, job, notification);

    await usecase.execute(buildRunCommand(job));

    const { job: sentJob } = usecase.sendMessage.execute.firstCall.args[0];
    expect(sentJob.sensitiveFields).to.deep.equal(SENSITIVE_FIELDS);
  });

  it('filters the run after its last step is stored as completed', async () => {
    const job = buildStepJob();
    const usecase = buildExecuteUsecase(sandbox, job, notification);

    await usecase.execute(buildRunCommand(job));

    sinon.assert.calledOnceWithExactly(usecase.filterRunIfDone.execute, { ...RUN, sensitiveFields: SENSITIVE_FIELDS });
    sinon.assert.calledWith(usecase.jobRepository.updateStatus, 'environment-id', 'job-id', JobStatusEnum.COMPLETED);
    sinon.assert.callOrder(usecase.jobRepository.updateStatus, usecase.filterRunIfDone.execute);
  });

  it('filters the run after a failing step halts it, once the step is failed and the rest canceled', async () => {
    const job = buildStepJob();
    const usecase = buildExecuteUsecase(sandbox, job, notification);
    usecase.sendMessage.execute.resolves({
      status: SendMessageStatus.FAILED,
      errorMessage: 'Provider error',
      shouldHalt: true,
    });

    await usecase.execute(buildRunCommand(job));

    sinon.assert.calledOnceWithExactly(usecase.filterRunIfDone.execute, { ...RUN, sensitiveFields: SENSITIVE_FIELDS });
    expect(usecase.jobRepository.findOneAndUpdate.firstCall.args[1]).to.deep.include({
      $set: { status: JobStatusEnum.FAILED, error: 'Provider error' },
    });
    sinon.assert.callOrder(
      usecase.jobRepository.findOneAndUpdate,
      usecase.jobRepository.cancelPendingJobs,
      usecase.filterRunIfDone.execute
    );
  });

  describe('when the chain is queued on', () => {
    let usecase: RunJobTestDouble;
    let triggerJob: JobEntity;

    beforeEach(() => {
      usecase = buildUsecase(sandbox);
      usecase.triggerAttachmentsService = {
        releaseReader: sandbox.stub().resolves(),
      } as unknown as TriggerAttachmentsService;
      triggerJob = buildJob({ payload: undefined });
    });

    it('filters the run once the chain has no next job', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(null);

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.calledOnceWithExactly(usecase.filterRunIfDone.execute, {
        ...RUN,
        sensitiveFields: SENSITIVE_FIELDS,
      });
    });

    it('does nothing for a run without sensitive fields', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(null);

      await usecase.tryQueueNextJobs(triggerJob, buildNotification());

      sinon.assert.notCalled(usecase.filterRunIfDone.execute);
    });

    it('waits while a next job is queued', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(
        buildJob({ _id: 'email-job-id', type: StepTypeEnum.EMAIL })
      );
      usecase.addJobUsecase.execute.resolves({ workflowStatus: null, deliveryLifecycleStatus: null });

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.notCalled(usecase.filterRunIfDone.execute);
    });

    it('leaves a run whose last job errored to SetJobAsFailed', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(null);

      await usecase.tryQueueNextJobs(triggerJob, notification, true);

      sinon.assert.notCalled(usecase.filterRunIfDone.execute);
    });

    it('filters the run when a failing next job halts it, once that job is failed and the rest canceled', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(
        buildJob({
          _id: 'email-job-id',
          type: StepTypeEnum.EMAIL,
          step: { _id: 'step-id', shouldStopOnFail: true },
        } as unknown as Partial<JobEntity>)
      );
      usecase.addJobUsecase.execute.rejects(new Error('failed to add the job'));

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.calledOnceWithExactly(usecase.filterRunIfDone.execute, {
        ...RUN,
        sensitiveFields: SENSITIVE_FIELDS,
      });
      sinon.assert.callOrder(
        usecase.setJobAsFailed.execute,
        usecase.jobRepository.cancelPendingJobs,
        usecase.filterRunIfDone.execute
      );
    });

    it('leaves a next job that failed with a retryable error to SetJobAsFailed', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(
        buildJob({
          _id: 'email-job-id',
          type: StepTypeEnum.EMAIL,
          step: { _id: 'step-id', shouldStopOnFail: true },
        } as unknown as Partial<JobEntity>)
      );
      usecase.addJobUsecase.execute.rejects(new Error(WEBHOOK_FILTER_REQUEST_FAILED_DATA));

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.notCalled(usecase.filterRunIfDone.execute);
      sinon.assert.calledOnce(usecase.setJobAsFailed.execute);
    });

    it('ends the chain when AddJob fails the next step: cancels the steps after it, then releases and filters', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(
        buildJob({ _id: 'delay-job-id', type: StepTypeEnum.DELAY })
      );
      usecase.jobRepository.cancelPendingJobs.resolves([buildJob({ _id: 'email-job-id', type: StepTypeEnum.EMAIL })]);
      usecase.addJobUsecase.execute.resolves({
        workflowStatus: WorkflowRunStatusEnum.ERROR,
        deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.ERRORED,
      });

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.calledOnceWithExactly(usecase.jobRepository.cancelPendingJobs, {
        transactionId: 'transaction-id',
        _environmentId: 'environment-id',
        _subscriberId: 'subscriber-id',
        _templateId: 'template-id',
      });
      sinon.assert.calledOnceWithExactly(usecase.stepRunV2Writer.writeByIds, {
        environmentId: 'environment-id',
        organizationId: 'organization-id',
        jobIds: ['email-job-id'],
      });
      sinon.assert.calledOnce(usecase.createExecutionDetails.execute);
      sinon.assert.calledOnceWithExactly(usecase.filterRunIfDone.execute, {
        ...RUN,
        sensitiveFields: SENSITIVE_FIELDS,
      });
      sinon.assert.callOrder(
        usecase.jobRepository.cancelPendingJobs,
        usecase.createExecutionDetails.execute,
        usecase.triggerAttachmentsService.releaseReader as sinon.SinonStub,
        usecase.filterRunIfDone.execute
      );
      // The lifecycle update ran while the later steps were pending, so the final stage is asked again here.
      sinon.assert.calledOnceWithExactly(usecase.runFinalizer.finalizeRun, RUN);
      sinon.assert.callOrder(usecase.jobRepository.cancelPendingJobs, usecase.runFinalizer.finalizeRun);
    });

    it('leaves the final stage to the lifecycle update when the chain ends without a failed step', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(null);

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.calledOnce(usecase.workflowRunService.updateDeliveryLifecycle);
      sinon.assert.notCalled(usecase.runFinalizer.finalizeRun);
    });

    it('filters the run when a throttle skips the steps after it', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(
        buildJob({ _id: 'throttle-job-id', type: StepTypeEnum.THROTTLE })
      );
      usecase.addJobUsecase.execute.resolves({
        workflowStatus: WorkflowRunStatusEnum.COMPLETED,
        deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.SKIPPED,
      });

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.calledOnceWithExactly(usecase.filterRunIfDone.execute, {
        ...RUN,
        sensitiveFields: SENSITIVE_FIELDS,
      });
    });

    it('waits when the digest is merged: its owner still runs', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(
        buildJob({ _id: 'digest-job-id', type: StepTypeEnum.DIGEST })
      );
      usecase.addJobUsecase.execute.resolves({
        workflowStatus: WorkflowRunStatusEnum.COMPLETED,
        deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.MERGED,
      });

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.notCalled(usecase.filterRunIfDone.execute);
    });

    it('asks the run filter when the digest is skipped: no step may be left after it', async () => {
      usecase.jobRepository.claimNextChildAsQueued.resolves(
        buildJob({ _id: 'digest-job-id', type: StepTypeEnum.DIGEST })
      );
      usecase.addJobUsecase.execute.resolves({
        workflowStatus: WorkflowRunStatusEnum.COMPLETED,
        deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.SKIPPED,
      });

      await usecase.tryQueueNextJobs(triggerJob, notification);

      sinon.assert.calledOnceWithExactly(usecase.filterRunIfDone.execute, {
        ...RUN,
        sensitiveFields: SENSITIVE_FIELDS,
      });
    });
  });
});
