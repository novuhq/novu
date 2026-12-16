import { WorkflowRunStatusEnum } from '@novu/application-generic';
import { JobStatusEnum } from '@novu/dal';
import { StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SetJobAsFailedCommand } from './set-job-as.command';
import { SetJobAsFailed } from './set-job-as-failed.usecase';

describe('SetJobAsFailed', () => {
  const failedJob = {
    _id: 'job_1',
    _environmentId: 'env_1',
    _organizationId: 'org_1',
    _notificationId: 'notification_1',
    _subscriberId: 'subscriber_1',
    type: StepTypeEnum.EMAIL,
    status: JobStatusEnum.FAILED,
  };

  let updateJobStatus: { execute: sinon.SinonStub };
  let jobRepository: { setError: sinon.SinonStub };
  let workflowRunService: { updateDeliveryLifecycle: sinon.SinonStub };
  let filterFinishedRun: { execute: sinon.SinonStub };
  let usecase: SetJobAsFailed;

  function fail(isLastJobFailed: boolean) {
    return usecase.execute(
      SetJobAsFailedCommand.create({
        environmentId: 'env_1',
        organizationId: 'org_1',
        userId: 'user_1',
        jobId: 'job_1',
        isLastJobFailed,
      }),
      new Error('Provider error')
    );
  }

  beforeEach(() => {
    updateJobStatus = { execute: sinon.stub().resolves(failedJob) };
    jobRepository = { setError: sinon.stub().resolves() };
    workflowRunService = { updateDeliveryLifecycle: sinon.stub().resolves() };
    filterFinishedRun = { execute: sinon.stub().resolves() };
    usecase = new SetJobAsFailed(
      updateJobStatus as never,
      jobRepository as never,
      workflowRunService as never,
      filterFinishedRun as never
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  it("filters the job's run once the job is stored as failed", async () => {
    await fail(true);

    sinon.assert.calledOnceWithExactly(filterFinishedRun.execute, failedJob);
    sinon.assert.callOrder(updateJobStatus.execute, filterFinishedRun.execute);
    expect(workflowRunService.updateDeliveryLifecycle.firstCall.args[0].workflowStatus).to.equal(
      WorkflowRunStatusEnum.COMPLETED
    );
  });

  it('also filters when the caller expects a later job, which the filter waits for if it can still run', async () => {
    await fail(false);

    sinon.assert.calledOnceWithExactly(filterFinishedRun.execute, failedJob);
    expect(workflowRunService.updateDeliveryLifecycle.firstCall.args[0].workflowStatus).to.equal(
      WorkflowRunStatusEnum.PROCESSING
    );
  });

  it('does nothing more when no job matched', async () => {
    updateJobStatus.execute.resolves(null);

    expect(await fail(true)).to.equal(null);
    sinon.assert.notCalled(filterFinishedRun.execute);
  });
});
