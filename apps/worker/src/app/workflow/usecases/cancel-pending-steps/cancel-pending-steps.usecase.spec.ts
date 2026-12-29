import { DetailEnum } from '@novu/application-generic';
import { ExecutionDetailsStatusEnum, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { CancelPendingSteps } from './cancel-pending-steps.usecase';

describe('CancelPendingSteps', () => {
  const failedJob = {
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
  };

  let jobRepository: { cancelPendingJobs: sinon.SinonStub };
  let stepRunV2Writer: { writeByIds: sinon.SinonStub };
  let createExecutionDetails: { execute: sinon.SinonStub };
  let logger: { setContext: sinon.SinonStub; error: sinon.SinonStub };
  let usecase: CancelPendingSteps;

  beforeEach(() => {
    jobRepository = { cancelPendingJobs: sinon.stub().resolves([]) };
    stepRunV2Writer = { writeByIds: sinon.stub() };
    createExecutionDetails = { execute: sinon.stub().resolves() };
    logger = { setContext: sinon.stub(), error: sinon.stub() };
    usecase = new CancelPendingSteps(
      jobRepository as never,
      stepRunV2Writer as never,
      createExecutionDetails as never,
      logger as never
    );
  });

  it("cancels the chain's pending steps and records each as canceled", async () => {
    jobRepository.cancelPendingJobs.resolves([
      { ...failedJob, _id: 'job_2' },
      { ...failedJob, _id: 'job_3' },
    ]);

    await usecase.execute(failedJob as never, 'Failed to cancel');

    sinon.assert.calledOnceWithExactly(jobRepository.cancelPendingJobs, {
      transactionId: 'transaction_1',
      _environmentId: 'env_1',
      _subscriberId: 'subscriber_1',
      _templateId: 'workflow_1',
    });
    sinon.assert.calledOnceWithExactly(stepRunV2Writer.writeByIds, {
      environmentId: 'env_1',
      organizationId: 'org_1',
      jobIds: ['job_2', 'job_3'],
    });
    const details = createExecutionDetails.execute.getCalls().map(({ args: [command] }) => command);
    expect(details.map(({ jobId, detail, status }) => ({ jobId, detail, status }))).to.deep.equal([
      { jobId: 'job_2', detail: DetailEnum.STEP_CANCELED, status: ExecutionDetailsStatusEnum.FAILED },
      { jobId: 'job_3', detail: DetailEnum.STEP_CANCELED, status: ExecutionDetailsStatusEnum.FAILED },
    ]);
  });

  it('records nothing when no step was pending', async () => {
    await usecase.execute(failedJob as never, 'Failed to cancel');

    sinon.assert.notCalled(stepRunV2Writer.writeByIds);
    sinon.assert.notCalled(createExecutionDetails.execute);
  });

  it("logs the caller's message and resolves when canceling fails, so the caller's chain still ends", async () => {
    jobRepository.cancelPendingJobs.rejects(new Error('Mongo is unavailable'));

    await usecase.execute(failedJob as never, 'Failed to cancel pending jobs after step failure');

    sinon.assert.calledOnce(logger.error);
    expect(logger.error.firstCall.args[1]).to.equal('Failed to cancel pending jobs after step failure');
    sinon.assert.notCalled(createExecutionDetails.execute);
  });
});
