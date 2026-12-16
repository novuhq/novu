import { JobStatusEnum } from '@novu/dal';
import { StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { CancelDelayed } from './cancel-delayed.usecase';

describe('CancelDelayed', () => {
  const mainDigestJob = {
    _id: 'main_digest',
    _environmentId: 'env_1',
    _organizationId: 'org_1',
    _notificationId: 'notification_1',
    _subscriberId: 'subscriber_1',
    type: StepTypeEnum.DIGEST,
    status: JobStatusEnum.DELAYED,
  };
  const followerDigestJob = {
    _id: 'follower_digest',
    _environmentId: 'env_1',
    _organizationId: 'org_1',
    _subscriberId: 'subscriber_1',
    type: StepTypeEnum.DIGEST,
    status: JobStatusEnum.MERGED,
  };
  const promotedFollowerDigestJob = { ...followerDigestJob, status: JobStatusEnum.DELAYED };
  const followerChildJob = { _id: 'follower_child', _environmentId: 'env_1', status: JobStatusEnum.PENDING };

  let jobRepository: {
    find: sinon.SinonStub;
    findOne: sinon.SinonStub;
    findOneAndUpdate: sinon.SinonStub;
    update: sinon.SinonStub;
    updateAllChildJobStatus: sinon.SinonStub;
  };
  let stepRunV2Writer: { write: sinon.SinonStub; writeMany: sinon.SinonStub; writeByIds: sinon.SinonStub };
  let filterRunIfDone: { executeMany: sinon.SinonStub };
  let logger: { setContext: sinon.SinonStub; error: sinon.SinonStub };
  let usecase: CancelDelayed;

  beforeEach(() => {
    jobRepository = {
      find: sinon.stub(),
      findOne: sinon.stub().resolves(followerDigestJob),
      findOneAndUpdate: sinon.stub().resolves(promotedFollowerDigestJob),
      update: sinon.stub().resolves({ matched: 1, modified: 1 }),
      updateAllChildJobStatus: sinon.stub().resolves([followerChildJob]),
    };
    jobRepository.find.onFirstCall().resolves([mainDigestJob]);
    jobRepository.find.resolves([]);
    stepRunV2Writer = { write: sinon.stub(), writeMany: sinon.stub(), writeByIds: sinon.stub() };
    filterRunIfDone = { executeMany: sinon.stub().resolves() };
    logger = { setContext: sinon.stub(), error: sinon.stub() };

    usecase = new CancelDelayed(
      jobRepository as never,
      { trace: sinon.stub().resolves() } as never,
      logger as never,
      stepRunV2Writer as never,
      filterRunIfDone as never
    );
  });

  afterEach(() => {
    sinon.restore();
  });

  const execute = () =>
    usecase.execute({ environmentId: 'env_1', organizationId: 'org_1', transactionId: 'tx_1' } as never);

  describe('step_runs_v2 writes', () => {
    it('re-reads the bulk-canceled jobs and writes the promoted follower and its children as updated', async () => {
      await execute();

      expect(
        stepRunV2Writer.writeByIds.calledOnceWithExactly({
          environmentId: 'env_1',
          organizationId: 'org_1',
          jobIds: ['main_digest'],
        })
      ).to.be.true;
      expect(stepRunV2Writer.write.calledOnceWithExactly(promotedFollowerDigestJob)).to.be.true;
      expect(stepRunV2Writer.writeMany.calledOnceWithExactly([followerChildJob])).to.be.true;
    });

    it('passes a null follower through when the MERGED -> DELAYED update matched nothing', async () => {
      jobRepository.findOneAndUpdate.resolves(null);

      await execute();

      expect(stepRunV2Writer.write.calledOnceWithExactly(null)).to.be.true;
    });
  });

  describe('filtering the canceled runs', () => {
    it('asks to filter the canceled run once the next digest owner took over its followers', async () => {
      await execute();

      sinon.assert.calledOnceWithExactly(filterRunIfDone.executeMany, {
        notificationIds: ['notification_1'],
        environmentId: 'env_1',
        organizationId: 'org_1',
      });
      // The followers point at the promoted owner before the canceled run is filtered, so they wait for its run.
      const repointFollowers = jobRepository.update
        .getCalls()
        .find((call) => call.calledWithMatch({ _mergedDigestId: 'main_digest' }));
      expect(repointFollowers?.calledBefore(filterRunIfDone.executeMany.firstCall)).to.be.true;
    });

    it('asks once for all the canceled runs of the transaction, each run once', async () => {
      jobRepository.find.onFirstCall().resolves([
        { ...mainDigestJob, _id: 'delay_1', type: StepTypeEnum.DELAY },
        { ...mainDigestJob, _id: 'delay_2', type: StepTypeEnum.DELAY, _notificationId: 'notification_2' },
      ]);
      jobRepository.find
        .onSecondCall()
        .resolves([{ ...mainDigestJob, _id: 'email_1', type: StepTypeEnum.EMAIL, status: JobStatusEnum.PENDING }]);

      const canceled = await execute();

      expect(canceled).to.be.true;
      sinon.assert.calledOnceWithExactly(filterRunIfDone.executeMany, {
        notificationIds: ['notification_1', 'notification_2'],
        environmentId: 'env_1',
        organizationId: 'org_1',
      });
    });

    it('reports the cancel without waiting for the runs to be filtered', async () => {
      filterRunIfDone.executeMany.returns(new Promise(() => {}));

      const canceled = await execute();

      expect(canceled).to.be.true;
      sinon.assert.calledOnce(filterRunIfDone.executeMany);
    });
  });
});
