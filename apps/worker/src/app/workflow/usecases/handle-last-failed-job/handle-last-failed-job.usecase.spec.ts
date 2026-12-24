import { DetailEnum } from '@novu/application-generic';
import { StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { CancelPendingSteps } from '../cancel-pending-steps';
import type { HandleLastFailedJobCommand } from './handle-last-failed-job.command';
import { HandleLastFailedJob } from './handle-last-failed-job.usecase';

describe('HandleLastFailedJob', () => {
  const RUN = { notificationId: 'notification_1', environmentId: 'env_1', organizationId: 'org_1' };
  // A plain command: `HandleLastFailedJobCommand.create` transforms the Error and loses its message.
  const command: HandleLastFailedJobCommand = {
    jobId: 'job_1',
    environmentId: 'env_1',
    organizationId: 'org_1',
    userId: 'user_1',
    error: new Error(JSON.stringify({ message: 'The webhook condition kept failing' })),
  };

  let jobRepository: { findOne: sinon.SinonStub; cancelPendingJobs: sinon.SinonStub };
  let createExecutionDetails: { execute: sinon.SinonStub };
  let queueNextJob: { execute: sinon.SinonStub };
  let stepRunV2Writer: { writeByIds: sinon.SinonStub };
  let filterRunIfDone: { execute: sinon.SinonStub };
  let runFinalizer: { finalizeRun: sinon.SinonStub };
  let usecase: HandleLastFailedJob;

  function failedJob(shouldStopOnFail: boolean) {
    return {
      _id: 'job_1',
      _environmentId: 'env_1',
      _organizationId: 'org_1',
      _notificationId: 'notification_1',
      _subscriberId: 'subscriber_1',
      subscriberId: 'ada',
      identifier: 'welcome',
      _templateId: 'workflow_1',
      _userId: 'user_1',
      transactionId: 'transaction_1',
      type: StepTypeEnum.EMAIL,
      step: { shouldStopOnFail },
    };
  }

  beforeEach(() => {
    jobRepository = { findOne: sinon.stub(), cancelPendingJobs: sinon.stub().resolves([]) };
    createExecutionDetails = { execute: sinon.stub().resolves() };
    queueNextJob = { execute: sinon.stub().resolves() };
    stepRunV2Writer = { writeByIds: sinon.stub() };
    filterRunIfDone = { execute: sinon.stub().resolves() };
    runFinalizer = { finalizeRun: sinon.stub().resolves() };
    const logger = { setContext: sinon.stub(), error: sinon.stub() };
    const cancelPendingSteps = new CancelPendingSteps(
      jobRepository as never,
      stepRunV2Writer as never,
      createExecutionDetails as never,
      logger as never
    );
    usecase = new HandleLastFailedJob(
      createExecutionDetails as never,
      queueNextJob as never,
      jobRepository as never,
      logger as never,
      cancelPendingSteps,
      filterRunIfDone as never,
      runFinalizer as never
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  it('cancels the steps after a step that halts its workflow, then filters the run', async () => {
    jobRepository.findOne.resolves(failedJob(true));
    jobRepository.cancelPendingJobs.resolves([{ ...failedJob(true), _id: 'job_2' }]);

    await usecase.execute(command);

    sinon.assert.calledOnceWithExactly(jobRepository.cancelPendingJobs, {
      transactionId: 'transaction_1',
      _environmentId: 'env_1',
      _subscriberId: 'subscriber_1',
      _templateId: 'workflow_1',
    });
    sinon.assert.calledOnceWithExactly(stepRunV2Writer.writeByIds, {
      environmentId: 'env_1',
      organizationId: 'org_1',
      jobIds: ['job_2'],
    });
    const details = createExecutionDetails.execute.getCalls().map((call) => call.args[0].detail);
    expect(details).to.deep.equal([DetailEnum.WEBHOOK_FILTER_FAILED_LAST_RETRY, DetailEnum.STEP_CANCELED]);
    sinon.assert.calledOnceWithExactly(filterRunIfDone.execute, RUN);
    // Only now is the run over: the steps after the failed one were pending until they were canceled.
    sinon.assert.calledOnceWithExactly(runFinalizer.finalizeRun, RUN);
    sinon.assert.callOrder(jobRepository.cancelPendingJobs, runFinalizer.finalizeRun);
    sinon.assert.notCalled(queueNextJob.execute);
  });

  it('queues the next step of a step that does not halt its workflow, and cancels nothing', async () => {
    jobRepository.findOne.resolves(failedJob(false));

    await usecase.execute(command);

    sinon.assert.calledOnce(queueNextJob.execute);
    sinon.assert.notCalled(jobRepository.cancelPendingJobs);
    sinon.assert.notCalled(filterRunIfDone.execute);
    sinon.assert.notCalled(runFinalizer.finalizeRun);
  });
});
