import { NotificationEntity, NotificationRepository } from '@novu/dal';
import { GetEventResourceUsage } from '@novu/ee-billing';
import { ApiServiceLevelEnum, HIDDEN_VALUE, StepTypeEnum } from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import { createSessionWithHide, signInAsAuthor, useDataPrivacyEnv } from '../../../../e2e/data-privacy-hide';
import { ParseEventRequest } from '../../events/usecases/parse-event-request';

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

    expect(body.message).to.equal('Can’t resend. Sensitive values were filtered.');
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

/**
 * Hide masks a run's payload and overrides for an Author in Production, but Resend reads the run from the database,
 * so the new run gets the stored values, never ••••••.
 */
describe('Resend workflow run - under Hide #novu-v2', () => {
  useDataPrivacyEnv();

  it('Resend as an Author delivers the stored values', async () => {
    const session = await createSessionWithHide();
    // Production has no feeds or layouts of its own.
    const template = await session.createTemplate({
      noFeedId: true,
      noLayoutId: true,
      steps: [{ type: StepTypeEnum.IN_APP, content: 'Your code is {{payload.otp}}' }],
    });
    const subscriber = await new SubscribersService(
      session.organization._id,
      session.environment._id
    ).createSubscriber();
    const payload = { otp: '1234' };
    const overrides = { email: { subject: 'Hi Jane' } };
    const run = await new NotificationRepository().create({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      _templateId: template._id,
      _subscriberId: subscriber._id,
      transactionId: `txn_${NotificationRepository.createObjectId()}`,
      payload,
      overrides,
      topics: [],
      channels: [StepTypeEnum.IN_APP],
    });
    const trigger = sinon.spy(ParseEventRequest.prototype, 'execute');
    await signInAsAuthor(session);

    const { body: shown } = await session.testAgent.get(`/v1/notifications/${run._id}`).expect(200);
    expect(shown.data.payload).to.deep.equal({ otp: HIDDEN_VALUE });

    await session.testAgent.post(`/v1/activity/workflow-runs/${run._id}/resend`).expect(201);

    expect(trigger.calledOnce).to.equal(true);
    const [command] = trigger.firstCall.args;
    expect(command.payload).to.deep.include(payload);
    expect(command.overrides).to.deep.equal(overrides);
    expect(command).to.have.property('to', subscriber.subscriberId);
  });
});
