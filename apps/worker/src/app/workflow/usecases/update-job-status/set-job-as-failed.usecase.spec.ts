import { WorkflowRunStatusEnum } from '@novu/application-generic';
import { JobStatusEnum } from '@novu/dal';
import { FeatureFlagsKeysEnum, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SetJobAsFailedCommand } from './set-job-as.command';
import { SetJobAsFailed } from './set-job-as-failed.usecase';

const RUN = { notificationId: 'notification_1', environmentId: 'env_1', organizationId: 'org_1' };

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
  let featureFlagsService: { getFlag: sinon.SinonStub };
  let sensitiveFieldFilter: { filterRun: sinon.SinonStub; filterConversation: sinon.SinonStub };
  let logger: { setContext: sinon.SinonStub; warn: sinon.SinonStub };
  let usecase: SetJobAsFailed;

  function setDataPrivacyEnabled(enabled: boolean) {
    featureFlagsService.getFlag
      .withArgs(sinon.match({ key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED }))
      .resolves(enabled);
  }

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
    featureFlagsService = { getFlag: sinon.stub().resolves(false) };
    sensitiveFieldFilter = { filterRun: sinon.stub().resolves(), filterConversation: sinon.stub().resolves() };
    logger = { setContext: sinon.stub(), warn: sinon.stub() };
    usecase = new SetJobAsFailed(
      updateJobStatus as never,
      jobRepository as never,
      workflowRunService as never,
      featureFlagsService as never,
      sensitiveFieldFilter,
      logger as never
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  it('filters the run when its last job failed, once the job is stored as failed', async () => {
    setDataPrivacyEnabled(true);

    await fail(true);

    sinon.assert.calledOnceWithExactly(sensitiveFieldFilter.filterRun, RUN);
    sinon.assert.callOrder(updateJobStatus.execute, sensitiveFieldFilter.filterRun);
    expect(workflowRunService.updateDeliveryLifecycle.firstCall.args[0].workflowStatus).to.equal(
      WorkflowRunStatusEnum.COMPLETED
    );
  });

  it('reads nothing for the run when Data privacy is off for the organization', async () => {
    setDataPrivacyEnabled(false);

    await fail(true);

    sinon.assert.notCalled(sensitiveFieldFilter.filterRun);
  });

  it('also asks to filter when the caller expects a later job, which the filter waits for if it can still run', async () => {
    setDataPrivacyEnabled(true);

    await fail(false);

    sinon.assert.calledOnceWithExactly(sensitiveFieldFilter.filterRun, RUN);
    expect(workflowRunService.updateDeliveryLifecycle.firstCall.args[0].workflowStatus).to.equal(
      WorkflowRunStatusEnum.PROCESSING
    );
  });

  it('logs and still returns the failed job when filtering fails', async () => {
    setDataPrivacyEnabled(true);
    sensitiveFieldFilter.filterRun.rejects(new Error('Mongo is unavailable'));

    const result = await fail(true);

    expect(result).to.equal(failedJob);
    sinon.assert.calledOnce(logger.warn);
  });

  it('does nothing more when no job matched', async () => {
    setDataPrivacyEnabled(true);
    updateJobStatus.execute.resolves(null);

    expect(await fail(true)).to.equal(null);
    sinon.assert.notCalled(sensitiveFieldFilter.filterRun);
  });
});
