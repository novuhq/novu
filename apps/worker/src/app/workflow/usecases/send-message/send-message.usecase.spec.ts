import { DetailEnum } from '@novu/application-generic';
import {
  DeliveryLifecycleDetail,
  DeliveryLifecycleStatusEnum,
  FeatureFlagsKeysEnum,
  PreferencesTypeEnum,
  StepTypeEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SendMessageCommand } from './send-message.command';
import { SendMessage } from './send-message.usecase';
import { SendMessageStatus } from './send-message-type.usecase';

const SUBSCRIBER = { _id: 'subscriber-db-id', subscriberId: 'subscriber-id' };

function buildCommand(overrides: Partial<SendMessageCommand> = {}): SendMessageCommand {
  const job = {
    _id: 'job-id',
    _environmentId: 'environment-id',
    _organizationId: 'organization-id',
    _subscriberId: SUBSCRIBER._id,
    _templateId: 'template-id',
    _notificationId: 'notification-id',
    subscriberId: SUBSCRIBER.subscriberId,
    transactionId: 'transaction-id',
    identifier: 'workflow',
    type: StepTypeEnum.PUSH,
    contextKeys: [],
    step: { _id: 'step-id', stepId: 'push-step', filters: [], template: { type: StepTypeEnum.PUSH } },
  };

  return {
    identifier: 'workflow',
    payload: {},
    overrides: {},
    step: job.step,
    transactionId: job.transactionId,
    notificationId: job._notificationId,
    _templateId: job._templateId,
    environmentId: job._environmentId,
    organizationId: job._organizationId,
    userId: 'user-id',
    subscriberId: job.subscriberId,
    _subscriberId: job._subscriberId,
    jobId: job._id,
    job,
    tags: [],
    contextKeys: [],
    workflow: { _id: 'template-id', steps: [] },
    subscriber: SUBSCRIBER,
    ...overrides,
  } as unknown as SendMessageCommand;
}

function buildUsecase(
  channelEnabled: boolean,
  { bridgeOutput = { outputs: {}, options: {} } as unknown, v1Disabled = false } = {}
) {
  const subscriberRepository = { findOne: sinon.stub().resolves(SUBSCRIBER) };
  const executeBridgeJob = { execute: sinon.stub().resolves(bridgeOutput) };
  const featureFlagsService = { getFlag: sinon.stub().resolves(v1Disabled) };
  const createExecutionDetails = { execute: sinon.stub().resolves() };
  const sendMessagePush = { execute: sinon.stub().resolves({ status: SendMessageStatus.SUCCESS }) };
  const getSubscriberTemplatePreference = {
    execute: sinon.stub().resolves({
      preference: { enabled: true, channels: { push: channelEnabled } },
      type: PreferencesTypeEnum.SUBSCRIBER_WORKFLOW,
    }),
  };
  const environmentRepository = {
    findByIdAndOrganization: sinon.stub().resolves({ _id: 'environment-id', name: 'Production', type: 'prod' }),
  };
  const passThroughCache = { get: (_store: unknown, _key: string, fetch: () => Promise<unknown>) => fetch() };

  const usecase = Object.assign(Object.create(SendMessage.prototype), {
    sendMessagePush,
    createExecutionDetails,
    getSubscriberTemplatePreferenceUsecase: getSubscriberTemplatePreference,
    conditionsFilter: { filter: sinon.stub().resolves({ passed: true, conditions: [] }) },
    subscriberRepository,
    tenantRepository: { findOne: sinon.stub().resolves(null) },
    analyticsService: { mixpanelTrack: sinon.stub() },
    contextRepository: { findByKeys: sinon.stub().resolves([]) },
    environmentVariableRepository: { findByEnvironment: sinon.stub().resolves([]) },
    environmentRepository,
    executeBridgeJob,
    inMemoryLRUCacheService: passThroughCache,
    createStepConditionEvaluationDetail: { execute: sinon.stub().resolves() },
    featureFlagsService,
  }) as SendMessage;

  return {
    usecase,
    executeBridgeJob,
    environmentRepository,
    sendMessagePush,
    subscriberRepository,
    getSubscriberTemplatePreference,
    featureFlagsService,
    createExecutionDetails,
  };
}

describe('SendMessage - preference gate', () => {
  it('skips a step disabled by preferences before building variables or calling the bridge', async () => {
    const { usecase, executeBridgeJob, environmentRepository, sendMessagePush, subscriberRepository } =
      buildUsecase(false);

    const result = await usecase.execute(buildCommand());

    expect(result).to.deep.equal({
      status: SendMessageStatus.SKIPPED,
      deliveryLifecycleState: {
        status: DeliveryLifecycleStatusEnum.SKIPPED,
        detail: DeliveryLifecycleDetail.SUBSCRIBER_PREFERENCE,
      },
    });
    expect(executeBridgeJob.execute.called).to.equal(false);
    expect(environmentRepository.findByIdAndOrganization.called).to.equal(false);
    expect(subscriberRepository.findOne.called).to.equal(false);
    expect(sendMessagePush.execute.called).to.equal(false);
  });

  it('hands the global preference read by RunJob to the preference evaluation', async () => {
    const { usecase, getSubscriberTemplatePreference } = buildUsecase(false);
    const subscriberGlobalPreference = { _id: 'global-preference-id' };

    await usecase.execute(buildCommand({ subscriberGlobalPreference } as unknown as Partial<SendMessageCommand>));

    expect(getSubscriberTemplatePreference.execute.firstCall.args[0].subscriberGlobalPreference).to.deep.equal(
      subscriberGlobalPreference
    );
  });

  it('passes the loaded environment to the bridge and delivers an enabled step', async () => {
    const { usecase, executeBridgeJob, environmentRepository, sendMessagePush } = buildUsecase(true);

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(environmentRepository.findByIdAndOrganization.calledOnce).to.equal(true);
    expect(executeBridgeJob.execute.firstCall.args[0].environment).to.deep.include({ _id: 'environment-id' });
    expect(sendMessagePush.execute.calledOnce).to.equal(true);
  });

  it('fetches the subscriber when RunJob did not provide it', async () => {
    const { usecase, subscriberRepository } = buildUsecase(false);

    await usecase.execute(buildCommand({ subscriber: undefined }));

    expect(subscriberRepository.findOne.calledOnce).to.equal(true);
  });
});

describe('SendMessage - v1 template rendering gate', () => {
  const ORG_ID = '5f5f5f5f0000000000000000';

  it('fails a v1 channel step when the runtime flag is on for the organization', async () => {
    const { usecase, sendMessagePush, featureFlagsService, createExecutionDetails } = buildUsecase(true, {
      bridgeOutput: null,
      v1Disabled: true,
    });

    const result = await usecase.execute(buildCommand({ organizationId: ORG_ID }));

    expect(result).to.deep.equal({
      status: SendMessageStatus.FAILED,
      errorMessage: DetailEnum.MESSAGE_CONTENT_V1_TEMPLATES_DISABLED,
    });
    expect(sendMessagePush.execute.called).to.equal(false);
    expect(createExecutionDetails.execute.firstCall.args[0].detail).to.equal(
      DetailEnum.MESSAGE_CONTENT_V1_TEMPLATES_DISABLED
    );

    const flagContext = featureFlagsService.getFlag.firstCall.args[0];
    expect(flagContext.key).to.equal(FeatureFlagsKeysEnum.IS_V1_CONTENT_TEMPLATES_RUNTIME_DISABLED);
    expect(flagContext.defaultValue).to.equal(false);
    expect(flagContext.organization).to.deep.equal({
      _id: ORG_ID,
      createdAt: new Date(0x5f5f5f5f * 1000).toISOString(),
    });
  });

  it('delivers a v1 channel step when the runtime flag is off', async () => {
    const { usecase, sendMessagePush } = buildUsecase(true, { bridgeOutput: null, v1Disabled: false });

    const result = await usecase.execute(buildCommand({ organizationId: ORG_ID }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(sendMessagePush.execute.calledOnce).to.equal(true);
  });

  it('does not read the flag for steps rendered by the bridge', async () => {
    const { usecase, sendMessagePush, featureFlagsService } = buildUsecase(true, { v1Disabled: true });

    const result = await usecase.execute(buildCommand({ organizationId: ORG_ID }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(sendMessagePush.execute.calledOnce).to.equal(true);
    expect(featureFlagsService.getFlag.called).to.equal(false);
  });

  it('still reports a step skipped by preferences as skipped', async () => {
    const { usecase, featureFlagsService } = buildUsecase(false, { bridgeOutput: null, v1Disabled: true });

    const result = await usecase.execute(buildCommand({ organizationId: ORG_ID }));

    expect(result.status).to.equal(SendMessageStatus.SKIPPED);
    expect(featureFlagsService.getFlag.called).to.equal(false);
  });
});
