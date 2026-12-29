import { ComputeJobWaitDurationService, WorkflowRunStatusEnum } from '@novu/application-generic';
import { JobEntity, JobStatusEnum } from '@novu/dal';
import { DelayTypeEnum, EnvironmentTypeEnum, FILTERED_VALUE, SECRET_MASK, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { ExecuteBridgeJobCommand } from '../execute-bridge-job';
import { AddJobCommand } from './add-job.command';
import { AddJob } from './add-job.usecase';

/**
 * Structural view of the collaborators the deferred path touches up to the bridge
 * `skip` check, so variable resolution can be asserted without booting the DI graph.
 */
type AddJobTestDouble = {
  executeDeferredJob: (command: AddJobCommand) => Promise<{
    workflowStatus: WorkflowRunStatusEnum | null;
    stepStatus?: string;
  }>;
  normalizeVariablesUsecase: { execute: sinon.SinonStub; getSubscriberBySubscriberId: sinon.SinonStub };
  contextRepository: { findByKeys: sinon.SinonStub };
  environmentRepository: { findByIdAndOrganization: sinon.SinonStub };
  environmentVariableRepository: { findByEnvironment: sinon.SinonStub };
  inMemoryLRUCacheService: { get: sinon.SinonStub };
  conditionsFilter: { filter: sinon.SinonStub };
  executeBridgeJob: { execute: sinon.SinonStub };
};

const ENVIRONMENT = {
  _id: 'environment-id',
  _organizationId: 'organization-id',
  name: 'Production',
  type: EnvironmentTypeEnum.PROD,
};

function buildUsecase(sandbox: sinon.SinonSandbox): AddJobTestDouble {
  const usecase = Object.create(AddJob.prototype) as AddJobTestDouble;
  usecase.normalizeVariablesUsecase = {
    execute: sandbox.stub().resolves({ payload: { type: 'a' }, subscriber: { subscriberId: 'subscriber-1' } }),
    getSubscriberBySubscriberId: sandbox.stub().resolves(null),
  };
  usecase.contextRepository = { findByKeys: sandbox.stub().resolves([]) };
  usecase.environmentRepository = { findByIdAndOrganization: sandbox.stub().resolves(ENVIRONMENT) };
  usecase.environmentVariableRepository = { findByEnvironment: sandbox.stub().resolves([]) };
  // Cache miss: run the loader.
  usecase.inMemoryLRUCacheService = {
    get: sandbox.stub().callsFake(async (_store, _key, loader: () => Promise<unknown>) => loader()),
  };
  usecase.conditionsFilter = {
    filter: sandbox.stub().callsFake(async ({ variables }) => ({ passed: true, variables })),
  };
  // Returning `skip` ends the deferred path right after the bridge call.
  usecase.executeBridgeJob = { execute: sandbox.stub().resolves({ options: { skip: true } }) };

  return usecase;
}

function buildCommand(jobOverrides: Partial<JobEntity> = {}): AddJobCommand {
  return {
    environmentId: 'environment-id',
    organizationId: 'organization-id',
    userId: 'user-id',
    jobId: 'job-id',
    job: {
      _id: 'job-id',
      _environmentId: 'environment-id',
      _organizationId: 'organization-id',
      _subscriberId: 'subscriber-db-id',
      subscriberId: 'subscriber-1',
      identifier: 'delay',
      type: StepTypeEnum.DELAY,
      payload: { type: 'a' },
      step: { filters: [] },
      ...jobOverrides,
    } as unknown as JobEntity,
  } as AddJobCommand;
}

function bridgeCommand(usecase: AddJobTestDouble): ExecuteBridgeJobCommand {
  return usecase.executeBridgeJob.execute.firstCall.args[0];
}

describe('AddJob - deferred step variables', () => {
  let sandbox: sinon.SinonSandbox;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
  });

  afterEach(() => {
    sandbox.restore();
  });

  for (const type of [StepTypeEnum.DELAY, StepTypeEnum.DIGEST, StepTypeEnum.THROTTLE]) {
    it(`passes the resolved trigger context to the ${type} step conditions and bridge skip check`, async () => {
      const usecase = buildUsecase(sandbox);
      usecase.contextRepository.findByKeys.resolves([
        { type: 'workspace', id: 'ws_1', data: { status: 'ACTIVE' } },
        { type: 'tenant', id: 'acme', data: {} },
      ]);

      const result = await usecase.executeDeferredJob(
        buildCommand({ type, contextKeys: ['workspace:ws_1', 'tenant:acme'] })
      );

      const expectedContext = {
        workspace: { id: 'ws_1', data: { status: 'ACTIVE' } },
        tenant: { id: 'acme', data: {} },
      };

      expect(
        usecase.contextRepository.findByKeys.calledOnceWithExactly('environment-id', 'organization-id', [
          'workspace:ws_1',
          'tenant:acme',
        ])
      ).to.equal(true);
      expect(usecase.conditionsFilter.filter.firstCall.args[0].variables.context).to.deep.equal(expectedContext);
      expect(bridgeCommand(usecase).variables?.context).to.deep.equal(expectedContext);
      expect(bridgeCommand(usecase).variables?.subscriber).to.deep.equal({ subscriberId: 'subscriber-1' });
      expect(result.stepStatus).to.equal(JobStatusEnum.SKIPPED);
    });
  }

  it('skips the context lookup and sends an empty context when the trigger had none', async () => {
    const usecase = buildUsecase(sandbox);

    await usecase.executeDeferredJob(buildCommand({ contextKeys: undefined }));

    expect(usecase.contextRepository.findByKeys.called).to.equal(false);
    expect(bridgeCommand(usecase).variables?.context).to.deep.equal({});
  });

  it('passes the trigger actor to the step conditions and bridge skip check', async () => {
    const usecase = buildUsecase(sandbox);
    const actor = { subscriberId: 'actor-1', firstName: 'Ada' };
    usecase.normalizeVariablesUsecase.getSubscriberBySubscriberId.resolves(actor);

    await usecase.executeDeferredJob(buildCommand({ actorId: 'actor-1' }));

    expect(
      usecase.normalizeVariablesUsecase.getSubscriberBySubscriberId.calledOnceWithExactly({
        subscriberId: 'actor-1',
        _environmentId: 'environment-id',
      })
    ).to.equal(true);
    expect(usecase.conditionsFilter.filter.firstCall.args[0].variables.actor).to.deep.equal(actor);
    expect(bridgeCommand(usecase).variables?.actor).to.deep.equal(actor);
  });

  it('skips the actor lookup when the trigger had no actor', async () => {
    const usecase = buildUsecase(sandbox);

    await usecase.executeDeferredJob(buildCommand());

    expect(usecase.normalizeVariablesUsecase.getSubscriberBySubscriberId.called).to.equal(false);
    expect(bridgeCommand(usecase).variables).to.not.have.property('actor');
  });

  it('passes env, with masked secrets, and the loaded environment to the bridge', async () => {
    const usecase = buildUsecase(sandbox);
    usecase.environmentVariableRepository.findByEnvironment.resolves([
      { key: 'REGION', value: 'eu', isSecret: false },
      { key: 'API_TOKEN', value: 'nv-enc:secret', isSecret: true },
      { key: 'name', value: 'overridden', isSecret: false },
    ]);

    await usecase.executeDeferredJob(buildCommand());

    expect(
      usecase.environmentVariableRepository.findByEnvironment.calledOnceWithExactly('organization-id', 'environment-id')
    ).to.equal(true);
    expect(usecase.inMemoryLRUCacheService.get.secondCall.args[1]).to.equal('organization-id:environment-id:masked');
    expect(bridgeCommand(usecase).variables?.env).to.deep.equal({
      REGION: 'eu',
      API_TOKEN: SECRET_MASK,
      name: 'Production',
      type: EnvironmentTypeEnum.PROD,
    });
    expect(bridgeCommand(usecase).environment).to.equal(ENVIRONMENT);
  });

  it('leaves env and the environment to ExecuteBridgeJob when the environment is not found', async () => {
    const usecase = buildUsecase(sandbox);
    usecase.environmentRepository.findByIdAndOrganization.resolves(null);

    await usecase.executeDeferredJob(buildCommand());

    expect(bridgeCommand(usecase).variables).to.not.have.property('env');
    expect(bridgeCommand(usecase).environment).to.equal(undefined);
  });
});

describe('AddJob - sensitive fields', () => {
  /** The collaborators `execute` touches before it hands a channel step to the queue. */
  type AddJobExecuteTestDouble = {
    execute: (command: AddJobCommand) => Promise<unknown>;
    logger: { trace: sinon.SinonStub; debug: sinon.SinonStub; info: sinon.SinonStub; warn: sinon.SinonStub };
    notificationRepository: { findOne: sinon.SinonStub };
    createExecutionDetails: { execute: sinon.SinonStub };
    executeNoneDeferredJob: sinon.SinonStub;
  };

  const SENSITIVE_FIELDS = ['loginLink'];

  let sandbox: sinon.SinonSandbox;
  let usecase: AddJobExecuteTestDouble;
  let command: AddJobCommand;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    usecase = Object.create(AddJob.prototype) as AddJobExecuteTestDouble;
    usecase.logger = { trace: sandbox.stub(), debug: sandbox.stub(), info: sandbox.stub(), warn: sandbox.stub() };
    usecase.notificationRepository = {
      findOne: sandbox.stub().resolves({ _id: 'notification-id', payload: {}, sensitiveFields: SENSITIVE_FIELDS }),
    };
    usecase.createExecutionDetails = { execute: sandbox.stub().resolves() };
    usecase.executeNoneDeferredJob = sandbox.stub().resolves({ workflowStatus: null, deliveryLifecycleStatus: null });
    command = buildCommand({
      type: StepTypeEnum.EMAIL,
      payload: undefined,
      _notificationId: 'notification-id',
      transactionId: 'transaction-id',
    });
  });

  afterEach(() => {
    sandbox.restore();
  });

  it("hands the run's sensitive fields to the job from the notification it reads", async () => {
    await usecase.execute(command);

    expect(command.job.sensitiveFields).to.deep.equal(SENSITIVE_FIELDS);
  });

  it('takes them from the notification RunJob already read, without reading it again', async () => {
    command.notification = {
      _id: 'notification-id',
      payload: {},
      sensitiveFields: ['otp'],
    } as unknown as AddJobCommand['notification'];

    await usecase.execute(command);

    expect(command.job.sensitiveFields).to.deep.equal(['otp']);
    sinon.assert.notCalled(usecase.notificationRepository.findOne);
  });
});

describe('AddJob - a dynamic delay that fails on a sensitive field', () => {
  /** The collaborators `executeDeferredJob` touches when a delay without a bridge fails. */
  type AddJobDelayTestDouble = AddJobTestDouble & {
    logger: { debug: sinon.SinonStub };
    computeJobWaitDurationService: ComputeJobWaitDurationService;
    createExecutionDetails: { execute: sinon.SinonStub };
    jobRepository: { findOneAndUpdate: sinon.SinonStub; updateOne: sinon.SinonStub };
    subscriberRepository: { findOne: sinon.SinonStub };
    stepRunV2Writer: { write: sinon.SinonStub };
  };

  const SECRET = 'tok_4821';
  let sandbox: sinon.SinonSandbox;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
  });

  afterEach(() => {
    sandbox.restore();
  });

  /** Runs a delay that fails: without a bridge, on the key in its step's settings, or on the key a bridge returned. */
  async function failDelay(sensitiveFields: string[] | undefined, bridgeKey?: string) {
    const usecase = buildUsecase(sandbox) as AddJobDelayTestDouble;
    usecase.executeBridgeJob.execute.resolves(
      bridgeKey ? { outputs: { type: DelayTypeEnum.DYNAMIC, dynamicKey: bridgeKey } } : null
    );
    usecase.logger = { debug: sandbox.stub() };
    usecase.computeJobWaitDurationService = new ComputeJobWaitDurationService();
    usecase.createExecutionDetails = { execute: sandbox.stub().resolves() };
    usecase.jobRepository = { findOneAndUpdate: sandbox.stub().resolves({}), updateOne: sandbox.stub().resolves() };
    usecase.subscriberRepository = { findOne: sandbox.stub().resolves(null) };
    usecase.stepRunV2Writer = { write: sandbox.stub() };

    const result = await usecase.executeDeferredJob(
      buildCommand({
        _notificationId: 'notification-id',
        transactionId: 'transaction-id',
        payload: { tokenExpiry: SECRET },
        sensitiveFields,
        step: {
          filters: [],
          metadata: { type: DelayTypeEnum.DYNAMIC, dynamicKey: 'payload.tokenExpiry' },
        } as unknown as JobEntity['step'],
      })
    );

    return {
      result,
      stepLog: usecase.createExecutionDetails.execute.lastCall.args[0].raw as string,
      jobUpdate: usecase.jobRepository.findOneAndUpdate.firstCall.args[1].$set,
      storedSettings: usecase.jobRepository.updateOne.firstCall?.args[1].$set,
      serverLogs: JSON.stringify(usecase.logger.debug.args),
    };
  }

  it("keeps the value out of the step log, the job's stored error with its stack, and the server log", async () => {
    const { result, stepLog, jobUpdate, serverLogs } = await failDelay(['token']);

    expect(result.workflowStatus).to.equal(WorkflowRunStatusEnum.ERROR);
    expect(jobUpdate.status).to.equal(JobStatusEnum.FAILED);
    expect(JSON.parse(stepLog).error).to.contain(`Dynamic delay value '${FILTERED_VALUE}' is not a valid format`);
    expect(jobUpdate.error.message).to.contain(FILTERED_VALUE);
    expect(jobUpdate.error.stack).to.contain(FILTERED_VALUE);
    expect(`${stepLog}${JSON.stringify(jobUpdate)}${serverLogs}`).to.not.contain(SECRET);
  });

  it('quotes the value in a run without sensitive fields', async () => {
    const { stepLog, jobUpdate } = await failDelay(undefined);

    expect(JSON.parse(stepLog).error).to.contain(SECRET);
    expect(jobUpdate.error.message).to.contain(SECRET);
  });

  it('stores the key a bridge returned when it is a path in the payload', async () => {
    const { storedSettings } = await failDelay(undefined, 'payload.tokenExpiry');

    expect(storedSettings).to.deep.equal({
      'step.metadata.type': DelayTypeEnum.DYNAMIC,
      'step.metadata.dynamicKey': 'payload.tokenExpiry',
    });
  });

  it("stores nothing of a key that was rendered to the payload's value, and still fails the delay", async () => {
    const { result, storedSettings, stepLog, jobUpdate } = await failDelay(undefined, SECRET);

    expect(storedSettings).to.deep.equal({ 'step.metadata.type': DelayTypeEnum.DYNAMIC });
    expect(result.workflowStatus).to.equal(WorkflowRunStatusEnum.ERROR);
    expect(JSON.parse(stepLog).error).to.contain('Dynamic delay key not found in payload');
    expect(`${stepLog}${JSON.stringify(jobUpdate)}`).to.not.contain(SECRET);
  });
});
