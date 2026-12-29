import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import {
  AnalyticsService,
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  PinoLogger,
  StandardQueueService,
} from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  EnvironmentRepository,
  JobEntity,
  JobRepository,
  MessageEntity,
  MessageRepository,
  NotificationRepository,
  NotificationTemplateRepository,
  OrganizationEntity,
} from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ChannelTypeEnum,
  FeatureFlagsKeysEnum,
  JobStatusEnum,
  SeverityLevelEnum,
  StepTypeEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { GetSubscriber } from '../../../subscribers/usecases/get-subscriber';
import { InboxNotificationDto } from '../../dtos/inbox-notification.dto';
import { MarkNotificationAsCommand } from '../mark-notification-as/mark-notification-as.command';
import { MarkNotificationAs } from '../mark-notification-as/mark-notification-as.usecase';
import { SnoozeNotificationCommand } from './snooze-notification.command';
import { SnoozeNotification } from './snooze-notification.usecase';

describe('SnoozeNotification', () => {
  const validNotificationId = '507f1f77bcf86cd799439011';
  const validEnvId = '507f1f77bcf86cd799439012';
  const validOrgId = '507f1f77bcf86cd799439013';
  const validJobId = '507f1f77bcf86cd799439014';
  const validSubscriberId = '507f1f77bcf86cd799439015';

  // Snooze durations in days
  const SNOOZE_DURATION = {
    ONE_HOUR: 1 / 24,
    ONE_DAY: 1,
    THIRTY_DAYS: 30, // Exceeds free tier limit
    NINETY_DAYS: 90, // Paid tier max
    HUNDRED_DAYS: 100, // Exceeds paid tier limit
  };

  let snoozeNotification: SnoozeNotification;
  let loggerMock: sinon.SinonStubbedInstance<PinoLogger>;
  let messageRepositoryMock: sinon.SinonStubbedInstance<MessageRepository>;
  let jobRepositoryMock: sinon.SinonStubbedInstance<JobRepository>;
  let notificationRepositoryMock: sinon.SinonStubbedInstance<NotificationRepository>;
  let standardQueueServiceMock: sinon.SinonStubbedInstance<StandardQueueService>;
  let organizationRepositoryMock: sinon.SinonStubbedInstance<CommunityOrganizationRepository>;
  let createExecutionDetailsMock: sinon.SinonStubbedInstance<CreateExecutionDetails>;
  let markNotificationAsMock: sinon.SinonStubbedInstance<MarkNotificationAs>;
  let analyticsServiceMock: sinon.SinonStubbedInstance<AnalyticsService>;
  let getSubscriberMock: sinon.SinonStubbedInstance<GetSubscriber>;
  let stepRunV2WriterMock: { write: sinon.SinonStub };
  let notificationTemplateRepositoryMock: sinon.SinonStubbedInstance<NotificationTemplateRepository>;
  let environmentRepositoryMock: sinon.SinonStubbedInstance<EnvironmentRepository>;
  let featureFlagsServiceMock: { getFlag: sinon.SinonStub };
  let runFinalizerMock: { isEnabled: sinon.SinonStub };

  const mockMessage: MessageEntity = {
    _id: validNotificationId,
    _jobId: validJobId,
    _environmentId: validEnvId,
    channel: ChannelTypeEnum.IN_APP,
    _subscriberId: validSubscriberId,
  } as MessageEntity;

  const mockJob: JobEntity = {
    _id: validJobId,
    _environmentId: validEnvId,
    _organizationId: validOrgId,
    _userId: validSubscriberId,
    payload: {
      subscriberId: validSubscriberId,
    },
    transactionId: 'transaction-id',
    status: JobStatusEnum.PENDING,
  } as JobEntity;

  const mockNotification: InboxNotificationDto = {
    id: validNotificationId,
    transactionId: 'transaction-id',
    body: 'Test notification',
    to: {
      subscriberId: validSubscriberId,
      id: validSubscriberId,
    },
    isSeen: false,
    isRead: false,
    isArchived: false,
    isSnoozed: true,
    snoozedUntil: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    channelType: ChannelTypeEnum.IN_APP,
    severity: SeverityLevelEnum.NONE,
  };

  beforeEach(() => {
    loggerMock = sinon.createStubInstance(PinoLogger);
    messageRepositoryMock = sinon.createStubInstance(MessageRepository);
    jobRepositoryMock = sinon.createStubInstance(JobRepository);
    notificationRepositoryMock = sinon.createStubInstance(NotificationRepository);
    standardQueueServiceMock = sinon.createStubInstance(StandardQueueService);
    organizationRepositoryMock = sinon.createStubInstance(CommunityOrganizationRepository);
    createExecutionDetailsMock = sinon.createStubInstance(CreateExecutionDetails);
    markNotificationAsMock = sinon.createStubInstance(MarkNotificationAs);
    analyticsServiceMock = sinon.createStubInstance(AnalyticsService);
    getSubscriberMock = sinon.createStubInstance(GetSubscriber);
    stepRunV2WriterMock = { write: sinon.stub() };
    notificationTemplateRepositoryMock = sinon.createStubInstance(NotificationTemplateRepository);
    environmentRepositoryMock = sinon.createStubInstance(EnvironmentRepository);
    featureFlagsServiceMock = { getFlag: sinon.stub().resolves(false) };
    runFinalizerMock = { isEnabled: sinon.stub().resolves(false) };

    // Mock the MarkNotificationAsCommand.create method
    sinon.stub(MarkNotificationAsCommand, 'create').returns({
      environmentId: validEnvId,
      organizationId: validOrgId,
      subscriberId: validSubscriberId,
      notificationId: validNotificationId,
      snoozedUntil: new Date(),
    } as MarkNotificationAsCommand);

    sinon.stub(CreateExecutionDetailsCommand, 'create').returns({} as any);
    sinon.stub(CreateExecutionDetailsCommand, 'getDetailsFromJob').returns({} as any);

    // @ts-expect-error Mocking the withTransaction method
    messageRepositoryMock.withTransaction = sinon.stub().callsFake((callback) => callback());

    snoozeNotification = new SnoozeNotification(
      loggerMock as any,
      messageRepositoryMock as any,
      jobRepositoryMock as any,
      notificationRepositoryMock as any,
      standardQueueServiceMock as any,
      organizationRepositoryMock as any,
      createExecutionDetailsMock as any,
      markNotificationAsMock as any,
      analyticsServiceMock as any,
      getSubscriberMock as any,
      stepRunV2WriterMock as any,
      notificationTemplateRepositoryMock as any,
      environmentRepositoryMock as any,
      featureFlagsServiceMock as any,
      runFinalizerMock as any
    );

    sinon.stub(JobRepository, 'createObjectId').returns('new-job-id');

    jobRepositoryMock.create.resolves(mockJob);
    jobRepositoryMock.findOne.resolves(mockJob);
    markNotificationAsMock.execute.resolves(mockNotification);
    createExecutionDetailsMock.execute.resolves();

    const orgEntity = {
      _id: validOrgId,
      name: 'Test Org',
      apiServiceLevel: ApiServiceLevelEnum.BUSINESS,
      createdAt: '2023-01-01T00:00:00.000Z',
      updatedAt: '2023-01-01T00:00:00.000Z',
    } as OrganizationEntity;

    organizationRepositoryMock.findOne.resolves(orgEntity);
    standardQueueServiceMock.add.resolves();
    getSubscriberMock.execute.resolves({ _id: validSubscriberId } as any);
    messageRepositoryMock.findOne.resolves(mockMessage);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('should throw NotFoundException when notification is not found', async () => {
    const command = createCommand(SNOOZE_DURATION.ONE_HOUR);
    messageRepositoryMock.findOne.resolves(null);

    try {
      await snoozeNotification.execute(command);
      expect.fail('Should have thrown NotFoundException');
    } catch (err) {
      expect(err).to.be.instanceOf(NotFoundException);
    }
  });

  it('should throw HttpException when snooze duration exceeds free tier limit (24 hours)', async () => {
    // Testing with 30 days (exceeds free tier 24-hour limit)
    const command = createCommand(SNOOZE_DURATION.THIRTY_DAYS);

    // Set organization to free tier
    const freeOrgEntity = {
      _id: validOrgId,
      name: 'Test Org',
      apiServiceLevel: ApiServiceLevelEnum.FREE,
      createdAt: '2023-01-01T00:00:00.000Z',
      updatedAt: '2023-01-01T00:00:00.000Z',
    } as OrganizationEntity;

    organizationRepositoryMock.findOne.resolves(freeOrgEntity);

    try {
      await snoozeNotification.execute(command);
      expect.fail('Should have thrown HttpException');
    } catch (err) {
      expect(err).to.be.instanceOf(HttpException);
      expect(err.getStatus()).to.equal(HttpStatus.PAYMENT_REQUIRED);
    }
  });

  it('should throw HttpException when snooze duration exceeds paid tier limit (90 days)', async () => {
    // Create a command with duration exceeding 90 days (paid tier max)
    const command = createCommand(SNOOZE_DURATION.HUNDRED_DAYS);

    try {
      await snoozeNotification.execute(command);
      expect.fail('Should have thrown HttpException');
    } catch (err) {
      expect(err).to.be.instanceOf(HttpException);
      expect(err.getStatus()).to.equal(HttpStatus.PAYMENT_REQUIRED);
    }
  });

  it('should successfully snooze a notification', async () => {
    const command = createCommand(SNOOZE_DURATION.ONE_HOUR);

    const result = await snoozeNotification.execute(command);

    expect(result).to.deep.equal(mockNotification);
    expect(jobRepositoryMock.create.calledOnce).to.be.true;
    const createCallArg = jobRepositoryMock.create.firstCall.args[0];
    // DELAYED so RunJob's atomic claim (QUEUED|DELAYED only) can claim the unsnooze delivery
    expect(createCallArg).to.have.property('status', JobStatusEnum.DELAYED);
    expect(createCallArg).to.have.property('delay').that.is.a('number');
    expect(createCallArg.payload).to.have.property('unsnooze', true);

    expect(markNotificationAsMock.execute.calledOnce).to.be.true;
    expect(standardQueueServiceMock.add.calledOnce).to.be.true;
    expect(createExecutionDetailsMock.execute.called).to.be.true;
  });

  it('persists the snooze end on the unsnooze job and writes the created job to step_runs_v2', async () => {
    const command = createCommand(SNOOZE_DURATION.ONE_HOUR);

    await snoozeNotification.execute(command);

    expect(jobRepositoryMock.create.firstCall.args[0].waitUntil).to.equal(command.snoozeUntil.toISOString());
    expect(stepRunV2WriterMock.write.calledOnceWithExactly(mockJob)).to.be.true;
  });

  it('does not write to step_runs_v2 when the snooze transaction fails', async () => {
    const command = createCommand(SNOOZE_DURATION.ONE_HOUR);
    markNotificationAsMock.execute.rejects(new Error('transaction aborted'));

    try {
      await snoozeNotification.execute(command);
      expect.fail('Should have thrown');
    } catch {
      expect(stepRunV2WriterMock.write.called).to.be.false;
    }
  });

  it('should enqueue the unsnooze job only after the transaction has closed', async () => {
    const command = createCommand(SNOOZE_DURATION.ONE_DAY);
    const sequence: string[] = [];
    let transactionDepth = 0;
    let transactionDepthAtEnqueue = -1;

    // Mirrors session.withTransaction: the session stays open for the whole callback.
    // @ts-expect-error Mocking the withTransaction method
    messageRepositoryMock.withTransaction = sinon.stub().callsFake(async (callback) => {
      transactionDepth += 1;
      sequence.push('transaction:begin');
      try {
        return await callback();
      } finally {
        sequence.push('transaction:end');
        transactionDepth -= 1;
      }
    });

    jobRepositoryMock.create.callsFake(async () => {
      sequence.push('job:create');

      return mockJob;
    });

    markNotificationAsMock.execute.callsFake(async () => {
      sequence.push('notification:snoozed');

      return mockNotification;
    });

    standardQueueServiceMock.add.callsFake(async () => {
      transactionDepthAtEnqueue = transactionDepth;
      sequence.push('queue:add');
    });

    await snoozeNotification.execute(command);

    /*
     * Enqueueing is an external call - SQS, or a CreateSchedule round trip to
     * EventBridge Scheduler for any snooze past the 900s delay cap. Doing it
     * inside the transaction pins a Mongo connection and its locks for the
     * length of that call, and an abort afterwards strands the schedule.
     */
    expect(standardQueueServiceMock.add.calledOnce).to.be.true;
    expect(transactionDepthAtEnqueue).to.equal(0);
    expect(sequence).to.deep.equal([
      'transaction:begin',
      'job:create',
      'notification:snoozed',
      'transaction:end',
      'queue:add',
    ]);
  });

  it('does not copy expireAt from the original job onto the unsnooze job', async () => {
    jobRepositoryMock.findOne.resolves({ ...mockJob, expireAt: new Date().toISOString() } as JobEntity);

    await snoozeNotification.execute(createCommand(SNOOZE_DURATION.ONE_HOUR));

    expect(jobRepositoryMock.create.firstCall.args[0]).to.not.have.property('expireAt');
  });

  it('dates the unsnooze job 7 days after it fires when job expiry is on, whatever date the original job has', async () => {
    runFinalizerMock.isEnabled.resolves(true);
    jobRepositoryMock.findOne.resolves({ ...mockJob, expireAt: new Date().toISOString() } as JobEntity);

    await snoozeNotification.execute(createCommand(SNOOZE_DURATION.ONE_HOUR));

    sinon.assert.calledWith(runFinalizerMock.isEnabled, { organizationId: validOrgId, environmentId: validEnvId });
    const createdJob = jobRepositoryMock.create.firstCall.args[0] as JobEntity;
    const firesAt = new Date(createdJob.waitUntil as string).getTime();
    const expireAt = new Date(createdJob.expireAt as string).getTime();
    expect(expireAt).to.be.at.least(firesAt + 7 * 24 * 60 * 60 * 1000);
    expect(expireAt).to.be.below(firesAt + 8 * 24 * 60 * 60 * 1000);
  });

  describe('with IS_FINISHED_JOB_READS_DISABLED on', () => {
    const workflowId = '507f1f77bcf86cd799439016';
    const notificationRunId = '507f1f77bcf86cd799439017';
    const messageTemplateId = '507f1f77bcf86cd799439018';
    const creatorId = '507f1f77bcf86cd799439019';
    const stepDatabaseId = '507f1f77bcf86cd79943901a';

    const inAppMessage = {
      ...mockMessage,
      _organizationId: validOrgId,
      _notificationId: notificationRunId,
      _templateId: workflowId,
      _messageTemplateId: messageTemplateId,
      templateIdentifier: 'welcome-workflow',
      stepId: 'in-app-step',
      providerId: 'novu',
      contextKeys: ['tenant:acme'],
    } as unknown as MessageEntity;

    beforeEach(() => {
      featureFlagsServiceMock.getFlag
        .withArgs(sinon.match({ key: FeatureFlagsKeysEnum.IS_FINISHED_JOB_READS_DISABLED }))
        .resolves(true);
      messageRepositoryMock.findOne.resolves(inAppMessage);
      notificationRepositoryMock.findOne.resolves({ payload: { firstName: 'Ada' } } as any);
      notificationTemplateRepositoryMock.findOne.resolves({
        _creatorId: creatorId,
        steps: [
          { _id: 'other-step', stepId: 'email-step', name: 'Email', _templateId: 'other-template' },
          { _id: stepDatabaseId, stepId: 'in-app-step', name: 'In-App', _templateId: messageTemplateId, active: true },
        ],
      } as any);
    });

    it('builds the unsnooze job from the message, notification and workflow without reading the original job', async () => {
      const command = createCommand(SNOOZE_DURATION.ONE_HOUR);

      await snoozeNotification.execute(command);

      expect(jobRepositoryMock.findOne.called).to.be.false;
      expect(notificationRepositoryMock.findOne.firstCall.args[0]).to.deep.equal({
        _id: notificationRunId,
        _environmentId: validEnvId,
      });
      expect(notificationTemplateRepositoryMock.findOne.firstCall.args[0]).to.deep.equal({
        _id: workflowId,
        _environmentId: validEnvId,
      });

      const createdJob = jobRepositoryMock.create.firstCall.args[0];
      expect(createdJob).to.include({
        _id: 'new-job-id',
        status: JobStatusEnum.DELAYED,
        type: StepTypeEnum.IN_APP,
        identifier: 'welcome-workflow',
        _notificationId: notificationRunId,
        _templateId: workflowId,
        _environmentId: validEnvId,
        _organizationId: validOrgId,
        _subscriberId: validSubscriberId,
        subscriberId: command.subscriberId,
        _userId: creatorId,
        providerId: 'novu',
        _parentId: null,
        waitUntil: command.snoozeUntil.toISOString(),
      });
      expect(createdJob.delay).to.be.a('number');
      expect(createdJob.transactionId).to.be.a('string');
      expect(createdJob.payload).to.deep.equal({ firstName: 'Ada', unsnooze: true });
      expect(createdJob.contextKeys).to.deep.equal(['tenant:acme']);
      expect(createdJob.step).to.deep.include({
        _id: stepDatabaseId,
        stepId: 'in-app-step',
        name: 'In-App',
        _templateId: messageTemplateId,
      });
      expect(createdJob.step.template).to.deep.equal({ _id: messageTemplateId, type: StepTypeEnum.IN_APP });
      expect(createdJob).to.not.have.property('expireAt');
      expect(standardQueueServiceMock.add.calledOnce).to.be.true;
    });

    it('dates the unsnooze job 7 days after it fires when job expiry is on', async () => {
      runFinalizerMock.isEnabled.resolves(true);

      await snoozeNotification.execute(createCommand(SNOOZE_DURATION.ONE_HOUR));

      const createdJob = jobRepositoryMock.create.firstCall.args[0] as JobEntity;
      const firesAt = new Date(createdJob.waitUntil as string).getTime();
      const expireAt = new Date(createdJob.expireAt as string).getTime();
      expect(expireAt).to.be.at.least(firesAt + 7 * 24 * 60 * 60 * 1000);
      expect(expireAt).to.be.below(firesAt + 8 * 24 * 60 * 60 * 1000);
    });

    it('resolves a variant message to its parent step', async () => {
      notificationTemplateRepositoryMock.findOne.resolves({
        _creatorId: creatorId,
        steps: [
          {
            _id: stepDatabaseId,
            stepId: 'in-app-step',
            name: 'In-App',
            _templateId: 'parent-template',
            variants: [{ _id: 'variant-step', _templateId: messageTemplateId }],
          },
        ],
      } as any);

      await snoozeNotification.execute(createCommand(SNOOZE_DURATION.ONE_HOUR));

      const createdJob = jobRepositoryMock.create.firstCall.args[0];
      expect(createdJob.step._id).to.equal(stepDatabaseId);
      expect(createdJob.step.variants).to.have.length(1);
    });

    it('falls back to a step stub and the environment API key user when the workflow is gone', async () => {
      notificationTemplateRepositoryMock.findOne.resolves(null);
      environmentRepositoryMock.findOne.resolves({ apiKeys: [{ _userId: 'api-key-user' }] } as any);

      await snoozeNotification.execute(createCommand(SNOOZE_DURATION.ONE_HOUR));

      expect(environmentRepositoryMock.findOne.firstCall.args[0]).to.deep.equal({
        _id: validEnvId,
        _organizationId: validOrgId,
      });
      const createdJob = jobRepositoryMock.create.firstCall.args[0];
      expect(createdJob._userId).to.equal('api-key-user');
      expect(createdJob.step).to.deep.equal({
        stepId: 'in-app-step',
        _templateId: messageTemplateId,
        active: true,
        template: { _id: messageTemplateId, type: StepTypeEnum.IN_APP },
      });
    });

    it('fails when the workflow run of the message no longer exists', async () => {
      notificationRepositoryMock.findOne.resolves(null);

      try {
        await snoozeNotification.execute(createCommand(SNOOZE_DURATION.ONE_HOUR));
        expect.fail('Should have thrown');
      } catch (err) {
        expect(err.message).to.contain(notificationRunId);
        expect(jobRepositoryMock.create.called).to.be.false;
      }
    });
  });

  it('should enqueue job with correct parameters', async () => {
    const delay = 3600000; // 1 hour in milliseconds

    await snoozeNotification.enqueueJob(mockJob, delay);

    expect(standardQueueServiceMock.add.calledOnce).to.be.true;
    const addCallArg = standardQueueServiceMock.add.firstCall.args[0];

    expect(addCallArg.data).to.deep.equal({
      _environmentId: mockJob._environmentId,
      _id: mockJob._id,
      _organizationId: mockJob._organizationId,
      _userId: mockJob._userId,
    });

    if (addCallArg.options) {
      expect(addCallArg.options).to.have.property('delay', delay);
      expect(addCallArg.options).to.have.property('attempts', 3);
      expect(addCallArg.options.backoff).to.have.property('type', 'exponential');
    }
  });

  function createCommand(days: number): SnoozeNotificationCommand {
    const snoozeUntil = new Date();
    snoozeUntil.setDate(snoozeUntil.getDate() + days);

    return {
      environmentId: validEnvId,
      organizationId: validOrgId,
      subscriberId: validSubscriberId,
      notificationId: validNotificationId,
      snoozeUntil,
    } as SnoozeNotificationCommand;
  }
});
