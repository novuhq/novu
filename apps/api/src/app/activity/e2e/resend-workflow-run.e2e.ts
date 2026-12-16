import { HttpRequestHeaderKeysEnum } from '@novu/application-generic';
import {
  EnvironmentRepository,
  NotificationRepository,
  NotificationTemplateEntity,
  NotificationTemplateRepository,
  SubscriberEntity,
  SubscriberRepository,
} from '@novu/dal';
import { ApiServiceLevelEnum, MemberRoleEnum, ROLE_PERMISSIONS, StepTypeEnum } from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import { subDays } from 'date-fns';
import { Types } from 'mongoose';

describe('Resend workflow run - POST /v1/activity/workflow-runs/:workflowRunId/resend #novu-v2', () => {
  const notificationRepository = new NotificationRepository();
  const notificationTemplateRepository = new NotificationTemplateRepository();
  const environmentRepository = new EnvironmentRepository();
  const subscriberRepository = new SubscriberRepository();

  let session: UserSession;
  let template: NotificationTemplateEntity;
  let subscriber: SubscriberEntity;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    template = await session.createTemplate({
      steps: [{ type: StepTypeEnum.IN_APP, content: 'Your code is {{code}}' }],
    });
    subscriber = await new SubscribersService(session.organization._id, session.environment._id).createSubscriber();
  });

  /** A finished run as the worker stores it, without running the worker. */
  async function createStoredRun(
    owner: { environmentId: string; organizationId: string; templateId: string; subscriberId: string } = {
      environmentId: session.environment._id,
      organizationId: session.organization._id,
      templateId: template._id,
      subscriberId: subscriber._id,
    }
  ) {
    return notificationRepository.create({
      _environmentId: owner.environmentId,
      _organizationId: owner.organizationId,
      _templateId: owner.templateId,
      _subscriberId: owner.subscriberId,
      transactionId: `txn_${NotificationRepository.createObjectId()}`,
      payload: { code: '123456' },
      topics: [],
      channels: [StepTypeEnum.IN_APP],
    });
  }

  function resend(workflowRunId: string) {
    return session.testAgent.post(`/v1/activity/workflow-runs/${workflowRunId}/resend`);
  }

  it("triggers a new run with the stored run's payload, overrides and context from only its ID", async () => {
    const overrides = { email: { senderName: 'Resend test' } };
    const { body: triggered } = await session.testAgent
      .post('/v1/events/trigger')
      .send({
        name: template.triggers[0].identifier,
        to: subscriber.subscriberId,
        payload: { code: '123456' },
        overrides,
        context: { tenant: 'org-acme', app: { id: 'jira', data: { name: 'Jira' } } },
      })
      .expect(201);
    await session.waitForJobCompletion(template._id);

    const original = await notificationRepository.findOne({
      _environmentId: session.environment._id,
      transactionId: triggered.data.transactionId,
    });
    expect(original, 'original run').to.be.ok;
    expect(original!.contextKeys).to.have.members(['tenant:org-acme', 'app:jira']);

    const requestedAt = new Date();
    const { body } = await resend(original!._id).expect(201);
    const respondedAt = new Date();

    expect(body.data).to.include({ acknowledged: true, status: 'processed' });
    expect(body.data.transactionId).to.be.a('string').and.not.equal(original!.transactionId);

    await session.waitForJobCompletion(template._id);

    const resent = await notificationRepository.findOne({
      _environmentId: session.environment._id,
      transactionId: body.data.transactionId,
    });

    expect(resent, 'resent run').to.be.ok;
    expect(resent!._templateId).to.equal(template._id);
    expect(resent!._subscriberId).to.equal(subscriber._id);
    expect(resent!.payload).to.deep.include({
      code: '123456',
      __source: 'dashboard',
      __resent_transaction_id: original!.transactionId,
    });
    expect(new Date(resent!.payload.__resent_at)).to.be.within(requestedAt, respondedAt);
    expect(resent!.overrides).to.deep.equal(overrides);
    expect(resent!.contextKeys).to.have.members(original!.contextKeys!);
  });

  it("refuses another environment's run and another organization's run as not found", async () => {
    const environments = await environmentRepository.findOrganizationEnvironments(session.organization._id);
    const otherEnvironment = environments.find((environment) => environment._id !== session.environment._id);
    const otherEnvironmentRun = await createStoredRun({
      environmentId: otherEnvironment!._id,
      organizationId: session.organization._id,
      templateId: template._id,
      subscriberId: subscriber._id,
    });

    const otherSession = new UserSession();
    await otherSession.initialize();
    const otherTemplate = await otherSession.createTemplate();
    const otherSubscriber = await new SubscribersService(
      otherSession.organization._id,
      otherSession.environment._id
    ).createSubscriber();
    const otherOrganizationRun = await createStoredRun({
      environmentId: otherSession.environment._id,
      organizationId: otherSession.organization._id,
      templateId: otherTemplate._id,
      subscriberId: otherSubscriber._id,
    });

    const { body: environmentBody } = await resend(otherEnvironmentRun._id).expect(404);
    const { body: organizationBody } = await resend(otherOrganizationRun._id).expect(404);

    expect(environmentBody.message).to.equal('Workflow run not found');
    expect(organizationBody.message).to.equal('Workflow run not found');
  });

  it('refuses a run whose workflow was deleted as not found', async () => {
    const run = await createStoredRun();
    await notificationTemplateRepository.delete({ _id: template._id, _environmentId: session.environment._id });

    const { body } = await resend(run._id).expect(404);

    expect(body.message).to.equal('The workflow of this run no longer exists');
  });

  it('refuses a run whose subscriber was deleted as not found, instead of creating the subscriber again', async () => {
    const run = await createStoredRun();
    await subscriberRepository.delete({ _id: subscriber._id, _environmentId: session.environment._id });

    const { body } = await resend(run._id).expect(404);

    expect(body.message).to.equal('The subscriber of this run no longer exists');
  });

  it("refuses a run older than the plan's retention window", async () => {
    const run = await createStoredRun();
    await notificationRepository._model.collection.updateOne(
      { _id: new Types.ObjectId(run._id) },
      { $set: { createdAt: subDays(new Date(), 3) } }
    );

    const { body } = await resend(run._id).expect(402);

    expect(body.message).to.contain("older than your plan's retention period");

    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);

    await resend(run._id).expect(201);
  });

  it('refuses an ID that is not a run ID as invalid', async () => {
    await resend('not-a-run-id').expect(422);
  });

  describe('with RBAC on', () => {
    let originalRbacEnabled: string | undefined;

    before(() => {
      originalRbacEnabled = process.env.IS_RBAC_ENABLED;
      (process.env as Record<string, string>).IS_RBAC_ENABLED = 'true';
    });

    after(() => {
      if (originalRbacEnabled === undefined) {
        delete process.env.IS_RBAC_ENABLED;
      } else {
        process.env.IS_RBAC_ENABLED = originalRbacEnabled;
      }
    });

    it('refuses a Viewer', async () => {
      const run = await createStoredRun();
      await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);
      await session.updateEETokenClaims({ org_permissions: ROLE_PERMISSIONS[MemberRoleEnum.VIEWER] });

      const { body } = await resend(run._id).expect(403);

      expect(body.message).to.include('Insufficient permissions');
    });
  });

  it('refuses an API key and stays out of the public OpenAPI document', async () => {
    const run = await createStoredRun();

    await resend(run._id).set(HttpRequestHeaderKeysEnum.AUTHORIZATION, `ApiKey ${session.apiKey}`).expect(401);

    const { body: document } = await session.testAgent.get('/openapi.json').expect(200);
    expect(document.paths['/v1/activity/workflow-runs/{workflowRunId}/resend']).to.equal(undefined);
  });

  it("refuses while the organization's trigger kill switch is on", async () => {
    const run = await createStoredRun();
    const originalKillSwitch = process.env.IS_ORG_KILLSWITCH_FLAG_ENABLED;
    (process.env as Record<string, string>).IS_ORG_KILLSWITCH_FLAG_ENABLED = 'true';

    try {
      await resend(run._id).expect(503);
    } finally {
      if (originalKillSwitch === undefined) {
        delete process.env.IS_ORG_KILLSWITCH_FLAG_ENABLED;
      } else {
        process.env.IS_ORG_KILLSWITCH_FLAG_ENABLED = originalKillSwitch;
      }
    }
  });
});
