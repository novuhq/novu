import { Novu } from '@novu/api';
import { JobRepository, NotificationRepository, NotificationTemplateEntity, SubscriberEntity } from '@novu/dal';
import { StepTypeEnum } from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import { v4 as uuid } from 'uuid';
import { initNovuClassSdk } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';

/*
 * Runs against a worker started with IS_FINISHED_JOB_READS_DISABLED=true (see apps/worker/src/.env.test).
 * A trigger that reuses a transactionId is dropped by the worker. Finished jobs will expire from Mongo, so
 * the check reads notifications, which outlive the jobs of a run.
 */
describe('Trigger transactionId uniqueness #novu-v2', () => {
  let session: UserSession;
  let subscriber: SubscriberEntity;
  let template: NotificationTemplateEntity;
  let novuClient: Novu;
  const jobRepository = new JobRepository();
  const notificationRepository = new NotificationRepository();

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    subscriber = await subscriberService.createSubscriber();
    novuClient = initNovuClassSdk(session);
    template = await session.createTemplate({
      steps: [{ type: StepTypeEnum.IN_APP, content: 'transactionId uniqueness' }],
    });
  });

  async function triggerAndWait(transactionId: string) {
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      transactionId,
      to: [{ subscriberId: subscriber.subscriberId }],
    });
    await session.waitForJobCompletion(template._id);
  }

  function countRuns(transactionId: string) {
    return notificationRepository.count({ _environmentId: session.environment._id, transactionId });
  }

  function deleteJobsOfRun(transactionId: string) {
    return jobRepository.delete({ _environmentId: session.environment._id, transactionId });
  }

  it('drops a trigger that reuses a transactionId', async () => {
    const transactionId = uuid();

    await triggerAndWait(transactionId);
    await triggerAndWait(transactionId);

    expect(await countRuns(transactionId)).to.equal(1);
  });

  it('still drops the reused transactionId after the jobs of the first run are gone', async () => {
    const transactionId = uuid();

    await triggerAndWait(transactionId);
    const { deletedCount } = await deleteJobsOfRun(transactionId);
    expect(deletedCount).to.be.greaterThan(0);

    await triggerAndWait(transactionId);

    expect(await countRuns(transactionId)).to.equal(1);
  });
});
