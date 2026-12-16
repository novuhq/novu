import { FeatureFlagsKeysEnum } from '@novu/shared';
import sinon from 'sinon';
import { FilterRunIfDone } from './filter-run-if-done.usecase';

describe('FilterRunIfDone', () => {
  const run = { jobId: 'job_1', notificationId: 'notification_1', environmentId: 'env_1', organizationId: 'org_1' };

  let featureFlagsService: { getFlag: sinon.SinonStub };
  let sensitiveFieldFilter: { filterRun: sinon.SinonStub; filterConversation: sinon.SinonStub };
  let logger: { setContext: sinon.SinonStub; warn: sinon.SinonStub };
  let usecase: FilterRunIfDone;

  beforeEach(() => {
    featureFlagsService = { getFlag: sinon.stub().resolves(false) };
    sensitiveFieldFilter = { filterRun: sinon.stub().resolves(), filterConversation: sinon.stub().resolves() };
    logger = { setContext: sinon.stub(), warn: sinon.stub() };
    usecase = new FilterRunIfDone(featureFlagsService as never, sensitiveFieldFilter, logger as never);
  });

  afterEach(() => {
    sinon.restore();
  });

  it('asks the filter for the run when Data privacy is on for the organization', async () => {
    featureFlagsService.getFlag
      .withArgs(sinon.match({ key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED, organization: { _id: 'org_1' } }))
      .resolves(true);

    await usecase.execute(run);

    sinon.assert.calledOnceWithExactly(sensitiveFieldFilter.filterRun, {
      notificationId: 'notification_1',
      environmentId: 'env_1',
      organizationId: 'org_1',
    });
  });

  it('reads nothing for the run when Data privacy is off for the organization', async () => {
    await usecase.execute(run);

    sinon.assert.notCalled(sensitiveFieldFilter.filterRun);
  });

  it('logs and returns when filtering fails', async () => {
    featureFlagsService.getFlag.resolves(true);
    sensitiveFieldFilter.filterRun.rejects(new Error('Mongo is unavailable'));

    await usecase.execute(run);

    sinon.assert.calledOnce(logger.warn);
  });
});
