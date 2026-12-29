import { WorkflowRunStatusEnum } from '@novu/application-generic';
import { DeliveryLifecycleStatusEnum, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { StoreSubscriberJobs } from './store-subscriber-jobs.usecase';

function buildJobEntity(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'job_1',
    _userId: 'user_1',
    _environmentId: 'env_1',
    _organizationId: 'org_1',
    _subscriberId: 'subscriber_internal_1',
    subscriberId: 'subscriber_1',
    _notificationId: 'notification_1',
    _templateId: 'template_1',
    providerId: 'provider_1',
    transactionId: 'transaction_1',
    identifier: 'workflow-run-1',
    type: StepTypeEnum.EMAIL,
    bridge: false,
    controlVariables: {},
    ...overrides,
  };
}

describe('StoreSubscriberJobs', () => {
  let usecase: StoreSubscriberJobs;
  let jobRepository: { storeJobs: sinon.SinonStub };
  let traceLogRepository: { createStepRun: sinon.SinonStub };
  let addJob: { execute: sinon.SinonStub };
  let bulkCreateExecutionDetails: { execute: sinon.SinonStub };
  let stepRunV2Writer: { writeMany: sinon.SinonStub };
  let filterRunIfDone: { execute: sinon.SinonStub };
  let runFinalizer: { finalizeRun: sinon.SinonStub };

  beforeEach(() => {
    jobRepository = { storeJobs: sinon.stub() };
    traceLogRepository = { createStepRun: sinon.stub().resolves() };
    addJob = { execute: sinon.stub().resolves({ workflowStatus: null, deliveryLifecycleStatus: null }) };
    bulkCreateExecutionDetails = { execute: sinon.stub().resolves() };
    stepRunV2Writer = { writeMany: sinon.stub() };
    filterRunIfDone = { execute: sinon.stub().resolves() };
    runFinalizer = { finalizeRun: sinon.stub().resolves() };

    usecase = new StoreSubscriberJobs(
      addJob as never,
      jobRepository as never,
      bulkCreateExecutionDetails as never,
      traceLogRepository as never,
      stepRunV2Writer as never,
      filterRunIfDone as never,
      runFinalizer as never
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  it('emits step_created trace for each stored job', async () => {
    const job1 = buildJobEntity({ _id: 'job_1' });
    const job2 = buildJobEntity({ _id: 'job_2', type: StepTypeEnum.SMS });
    jobRepository.storeJobs.resolves([job1, job2]);

    await usecase.execute({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      jobs: [job1, job2],
    } as never);

    expect(traceLogRepository.createStepRun.calledOnce).to.be.true;

    const traces = traceLogRepository.createStepRun.getCall(0).args[0];
    expect(traces).to.have.length(2);

    expect(traces[0].event_type).to.equal('step_created');
    expect(traces[0].title).to.equal('Step created');
    expect(traces[0].status).to.equal('success');
    expect(traces[0].entity_id).to.equal('job_1');
    expect(traces[0].step_run_type).to.equal(StepTypeEnum.EMAIL);

    expect(traces[1].entity_id).to.equal('job_2');
    expect(traces[1].step_run_type).to.equal(StepTypeEnum.SMS);
  });

  it('emits step_created traces before invoking addJob', async () => {
    const job = buildJobEntity();
    jobRepository.storeJobs.resolves([job]);

    const callOrder: string[] = [];
    traceLogRepository.createStepRun.callsFake(async () => {
      callOrder.push('createStepRun');
    });
    addJob.execute.callsFake(async () => {
      callOrder.push('addJob');

      return { workflowStatus: null, deliveryLifecycleStatus: null };
    });

    await usecase.execute({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      jobs: [job],
    } as never);

    expect(callOrder).to.deep.equal(['createStepRun', 'addJob']);
  });

  it('populates trace fields from job metadata', async () => {
    const job = buildJobEntity({
      _id: 'job_42',
      _environmentId: 'env_42',
      _organizationId: 'org_42',
      subscriberId: 'ext_sub_42',
      _subscriberId: 'int_sub_42',
      _notificationId: 'notif_42',
      _templateId: 'tpl_42',
      providerId: 'prov_42',
      transactionId: 'tx_42',
      identifier: 'wf_run_42',
      type: StepTypeEnum.PUSH,
    });
    jobRepository.storeJobs.resolves([job]);

    await usecase.execute({
      environmentId: 'env_42',
      organizationId: 'org_42',
      userId: 'user_1',
      jobs: [job],
    } as never);

    const trace = traceLogRepository.createStepRun.getCall(0).args[0][0];
    expect(trace.environment_id).to.equal('env_42');
    expect(trace.organization_id).to.equal('org_42');
    expect(trace.external_subscriber_id).to.equal('ext_sub_42');
    expect(trace.subscriber_id).to.equal('int_sub_42');
    expect(trace.workflow_id).to.equal('tpl_42');
    expect(trace.provider_id).to.equal('prov_42');
    expect(trace.workflow_run_identifier).to.equal('wf_run_42');
    expect(trace.step_run_type).to.equal(StepTypeEnum.PUSH);
  });

  it('writes step_runs_v2 before emitting traces', async () => {
    const job = buildJobEntity();
    jobRepository.storeJobs.resolves([job]);

    const callOrder: string[] = [];
    stepRunV2Writer.writeMany.callsFake(() => {
      callOrder.push('writeMany');
    });
    traceLogRepository.createStepRun.callsFake(async () => {
      callOrder.push('createStepRun');
    });

    await usecase.execute({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      jobs: [job],
    } as never);

    expect(callOrder[0]).to.equal('writeMany');
    expect(callOrder[1]).to.equal('createStepRun');
  });

  it('writes the stored jobs to step_runs_v2 with their stored status', async () => {
    const job1 = buildJobEntity({ _id: 'job_1', status: 'pending' });
    const job2 = buildJobEntity({ _id: 'job_2', status: 'pending' });
    jobRepository.storeJobs.resolves([job1, job2]);

    await usecase.execute({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      jobs: [job1, job2],
    } as never);

    expect(stepRunV2Writer.writeMany.calledOnce).to.be.true;
    const [jobs, options] = stepRunV2Writer.writeMany.getCall(0).args;
    expect(jobs).to.deep.equal([job1, job2]);
    expect(options).to.equal(undefined);
  });

  it('still calls addJob even with a single stored job', async () => {
    const job = buildJobEntity();
    jobRepository.storeJobs.resolves([job]);

    await usecase.execute({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      jobs: [job],
    } as never);

    expect(addJob.execute.calledOnce).to.be.true;
    const addJobArg = addJob.execute.getCall(0).args[0];
    expect(addJobArg.jobId).to.equal('job_1');
  });

  it('still calls addJob when step_created trace emission fails', async () => {
    const job = buildJobEntity();
    jobRepository.storeJobs.resolves([job]);
    traceLogRepository.createStepRun.rejects(new Error('trace write failed'));

    await usecase.execute({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      jobs: [job],
    } as never);

    expect(addJob.execute.calledOnce).to.be.true;
    const addJobArg = addJob.execute.getCall(0).args[0];
    expect(addJobArg.jobId).to.equal('job_1');
  });

  it('asks the run filter when the first step skipped by AddJob may have ended the run', async () => {
    const job = buildJobEntity({ type: StepTypeEnum.DIGEST });
    jobRepository.storeJobs.resolves([job]);
    addJob.execute.resolves({
      workflowStatus: WorkflowRunStatusEnum.COMPLETED,
      deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.SKIPPED,
    });

    await usecase.execute({ environmentId: 'env_1', organizationId: 'org_1', userId: 'user_1', jobs: [job] } as never);

    sinon.assert.calledOnceWithExactly(filterRunIfDone.execute, {
      notificationId: 'notification_1',
      environmentId: 'env_1',
      organizationId: 'org_1',
    });
    sinon.assert.calledOnceWithExactly(runFinalizer.finalizeRun, {
      notificationId: 'notification_1',
      environmentId: 'env_1',
      organizationId: 'org_1',
    });
  });

  for (const result of [
    { workflowStatus: null, deliveryLifecycleStatus: null },
    { workflowStatus: WorkflowRunStatusEnum.COMPLETED, deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.MERGED },
  ]) {
    it(`leaves the run filter alone when AddJob reports ${result.deliveryLifecycleStatus ?? 'no status'}`, async () => {
      const job = buildJobEntity({ type: StepTypeEnum.DIGEST });
      jobRepository.storeJobs.resolves([job]);
      addJob.execute.resolves(result);

      await usecase.execute({
        environmentId: 'env_1',
        organizationId: 'org_1',
        userId: 'user_1',
        jobs: [job],
      } as never);

      sinon.assert.notCalled(filterRunIfDone.execute);
      sinon.assert.notCalled(runFinalizer.finalizeRun);
    });
  }
});
