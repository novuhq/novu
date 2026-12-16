import { WorkflowRunStatusEnum } from '@novu/application-generic';
import { JobStatusEnum } from '@novu/dal';
import { StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SetJobAsFailedCommand } from './set-job-as.command';
import { SetJobAsFailed } from './set-job-as-failed.usecase';

/** Like the ids on the document `updateStatus` returns: not strings. */
function objectIdLike(id: string) {
  return { toString: () => id };
}

describe('SetJobAsFailed', () => {
  const failedJob = {
    _id: objectIdLike('job_1'),
    _environmentId: objectIdLike('env_1'),
    _organizationId: objectIdLike('org_1'),
    _notificationId: objectIdLike('notification_1'),
    _subscriberId: 'subscriber_1',
    type: StepTypeEnum.EMAIL,
    status: JobStatusEnum.FAILED,
  };
  const RUN = { jobId: 'job_1', notificationId: 'notification_1', environmentId: 'env_1', organizationId: 'org_1' };

  let updateJobStatus: { execute: sinon.SinonStub };
  let jobRepository: { setError: sinon.SinonStub };
  let workflowRunService: { updateDeliveryLifecycle: sinon.SinonStub };
  let filterRunIfDone: { execute: sinon.SinonStub };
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
    filterRunIfDone = { execute: sinon.stub().resolves() };
    usecase = new SetJobAsFailed(
      updateJobStatus as never,
      jobRepository as never,
      workflowRunService as never,
      filterRunIfDone as never
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  it('asks FilterRunIfDone about the run, with string ids, once the job is stored as failed', async () => {
    await fail(true);

    sinon.assert.calledOnceWithExactly(filterRunIfDone.execute, RUN);
    sinon.assert.callOrder(updateJobStatus.execute, filterRunIfDone.execute);
    expect(workflowRunService.updateDeliveryLifecycle.firstCall.args[0].workflowStatus).to.equal(
      WorkflowRunStatusEnum.COMPLETED
    );
  });

  it('also asks when the caller expects a later job, which the filter waits for if it can still run', async () => {
    await fail(false);

    sinon.assert.calledOnceWithExactly(filterRunIfDone.execute, RUN);
    expect(workflowRunService.updateDeliveryLifecycle.firstCall.args[0].workflowStatus).to.equal(
      WorkflowRunStatusEnum.PROCESSING
    );
  });

  it('does nothing more when no job matched', async () => {
    updateJobStatus.execute.resolves(null);

    expect(await fail(true)).to.equal(null);
    sinon.assert.notCalled(filterRunIfDone.execute);
  });
});
