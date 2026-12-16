import { NotificationEntity, NotificationRepository } from '@novu/dal';
import { GetEventResourceUsage } from '@novu/ee-billing';
import { ApiServiceLevelEnum, StepTypeEnum } from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

describe('Resend workflow run - event quota #novu-v2', () => {
  let originalSelfHosted: string | undefined;

  before(() => {
    originalSelfHosted = process.env.IS_SELF_HOSTED;
    (process.env as Record<string, string>).IS_SELF_HOSTED = 'false';
  });

  after(() => {
    if (originalSelfHosted === undefined) {
      delete process.env.IS_SELF_HOSTED;
    } else {
      process.env.IS_SELF_HOSTED = originalSelfHosted;
    }
  });

  it('refuses a resend once the organization is over its event quota, like a trigger', async () => {
    const session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.FREE);
    const template = await session.createTemplate({ steps: [{ type: StepTypeEnum.IN_APP, content: 'Hello' }] });
    const subscriber = await new SubscribersService(
      session.organization._id,
      session.environment._id
    ).createSubscriber();
    const run = await new NotificationRepository().create({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      _templateId: template._id,
      _subscriberId: subscriber._id,
      transactionId: `txn_${NotificationRepository.createObjectId()}`,
      payload: {},
      topics: [],
      channels: [StepTypeEnum.IN_APP],
    });
    // BillingModule is imported by more than one module, so every instance must see the stub.
    sinon.stub(GetEventResourceUsage.prototype, 'execute').resolves({
      remaining: 0,
      limit: 100,
      success: false,
      start: 1609459200000,
      reset: 1612137600000,
      apiServiceLevel: ApiServiceLevelEnum.FREE,
      isCappedTrial: false,
    });

    const response = await session.testAgent.post(`/v1/activity/workflow-runs/${run._id}/resend`);

    expect(response.status).to.equal(402);
    expect(response.headers['x-quotalimit-limit']).to.equal('100');
  });
});

describe('Resend workflow run - filtered sensitive values #novu-v2', () => {
  let session: UserSession;
  let templateId: string;
  let subscriberId: string;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    const template = await session.createTemplate({ steps: [{ type: StepTypeEnum.IN_APP, content: 'Hello' }] });
    const subscriber = await new SubscribersService(
      session.organization._id,
      session.environment._id
    ).createSubscriber();
    templateId = template._id;
    subscriberId = subscriber._id;
  });

  /** A run as the worker stores it: with Filter on it carries `sensitiveFields`, and `[filtered]` once it ended. */
  function createStoredRun(run: Pick<NotificationEntity, 'payload' | 'overrides' | 'sensitiveFields'>) {
    return new NotificationRepository().create({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      _templateId: templateId,
      _subscriberId: subscriberId,
      transactionId: `txn_${NotificationRepository.createObjectId()}`,
      topics: [],
      channels: [StepTypeEnum.IN_APP],
      ...run,
    });
  }

  function resend(workflowRunId: string) {
    return session.testAgent.post(`/v1/activity/workflow-runs/${workflowRunId}/resend`);
  }

  it('refuses a run whose payload was filtered, since resending would deliver [filtered]', async () => {
    const run = await createStoredRun({ payload: { code: '[filtered]', name: 'Ada' }, sensitiveFields: ['code'] });

    const { body } = await resend(run._id).expect(409);

    expect(body.message).to.equal("Sensitive values were filtered, so this run can't be resent.");
  });

  it('refuses a run whose overrides were filtered', async () => {
    const run = await createStoredRun({
      payload: { name: 'Ada' },
      overrides: { email: { apiKey: '[filtered]' } },
      sensitiveFields: ['api key'],
    });

    await resend(run._id).expect(409);
  });

  it('refuses a run filtered under a key named like the payload itself', async () => {
    const run = await createStoredRun({ payload: { payload: '[filtered]' }, sensitiveFields: ['payload'] });

    await resend(run._id).expect(409);
  });

  it('resends a run with sensitive fields whose values are still real, before the run ended', async () => {
    const run = await createStoredRun({ payload: { code: '123456' }, sensitiveFields: ['code'] });

    await resend(run._id).expect(201);
  });

  it('resends a run without sensitive fields, whatever its values read', async () => {
    const run = await createStoredRun({ payload: { code: '[filtered]' } });

    await resend(run._id).expect(201);
  });
});
