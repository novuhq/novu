import {
  LogRepository,
  StepRunRepository,
  TraceLogRepository,
  WorkflowRunRepository,
  WorkflowRunStatusEnum,
} from '@novu/application-generic';
import { JobRepository, JobStatusEnum, NotificationRepository } from '@novu/dal';
import { HIDDEN_VALUE, StepTypeEnum } from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  apiKeyHeader,
  createSessionWithHide,
  setHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';

const H = HIDDEN_VALUE;
const PAYLOAD = { otp: '1234', orderId: 'A-1' };
const OVERRIDES = { email: { subject: 'Hi Jane' } };
const RAW = JSON.stringify({ otp: '1234', messageId: 'provider-message-1' });

const notificationRepository = new NotificationRepository();
const jobRepository = new JobRepository();

/**
 * Hide applies in Production to members without `org:settings:read`, while Data privacy is on. Each test starts in
 * Production with Hide on (all three options), signed in as the Owner who turned it on. The run, its step and the
 * step's trace are written to ClickHouse directly, as the worker would write them.
 */
describe('Workflow runs under Hide - /activity/workflow-runs #novu-v2', () => {
  useDataPrivacyEnv({ IS_STEP_RUN_LOGS_WRITE_ENABLED: 'true', IS_TRACE_LOGS_ENABLED: 'true' });
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
  });

  async function seedRun() {
    const owner = { _environmentId: session.environment._id, _organizationId: session.organization._id };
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
    const notification = await notificationRepository.create({
      ...owner,
      _templateId: template._id,
      _subscriberId: subscriber._id,
      transactionId: `txn_${NotificationRepository.createObjectId()}`,
      channels: [StepTypeEnum.IN_APP],
      payload: PAYLOAD,
      overrides: OVERRIDES,
      to: { subscriberId: subscriber.subscriberId, email: subscriber.email },
      topics: [],
    });
    const job = await jobRepository.create({
      ...owner,
      _templateId: template._id,
      _notificationId: notification._id,
      _subscriberId: subscriber._id,
      _userId: session.user._id,
      subscriberId: subscriber.subscriberId,
      transactionId: notification.transactionId,
      type: StepTypeEnum.IN_APP,
      status: JobStatusEnum.COMPLETED,
      step: template.steps[0],
      providerId: 'novu',
      payload: PAYLOAD,
    });

    await session.testServer?.getService(WorkflowRunRepository).create(notification, template, {
      status: WorkflowRunStatusEnum.COMPLETED,
      userId: session.user._id,
      externalSubscriberId: subscriber.subscriberId,
    });
    await session.testServer?.getService(StepRunRepository).create(job);
    await session.testServer?.getService(TraceLogRepository).createStepRun([
      {
        created_at: LogRepository.formatDateTime64(new Date()),
        organization_id: session.organization._id,
        environment_id: session.environment._id,
        user_id: null,
        subscriber_id: subscriber._id,
        external_subscriber_id: subscriber.subscriberId,
        event_type: 'message_sent',
        title: 'Message sent',
        message: null,
        raw_data: RAW,
        status: 'success',
        entity_id: job._id,
        step_run_type: 'in_app',
        workflow_run_identifier: template.triggers[0].identifier,
        workflow_id: template._id,
        provider_id: 'novu',
      },
    ]);

    return { workflowRunId: notification._id, subscriberId: subscriber.subscriberId };
  }

  it('shows an Author a run with its payload, overrides and step results hidden, IDs and steps kept', async () => {
    const { workflowRunId, subscriberId } = await seedRun();
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v1/activity/workflow-runs/${workflowRunId}`).expect(200);

    expect(body.data).to.deep.include({
      id: workflowRunId,
      subscriberId,
      payload: { otp: H, orderId: H },
      overrides: { email: { subject: H } },
    });
    expect(body.data.redaction.hidden).to.deep.equal([]);
    expect(body.data.redaction.wholeBlocks).to.include.members([
      'payload',
      'steps.0.executionDetails.0.raw',
      'overrides',
    ]);
    expect(body.data.steps[0]).to.deep.include({ stepType: 'in_app', status: 'completed' });
    expect(body.data.steps[0].executionDetails[0]).to.deep.include({
      detail: 'Message sent',
      eventType: 'message_sent',
    });
    expect(JSON.parse(body.data.steps[0].executionDetails[0].raw)).to.deep.equal({ otp: H, messageId: H });
  });

  it('shows an Author the run list as the Owner sees it, since a row holds only IDs, status and timing', async () => {
    const { workflowRunId, subscriberId } = await seedRun();

    const { body: ownerList } = await session.testAgent.get('/v1/activity/workflow-runs').expect(200);
    await signInAsAuthor(session);
    const { body: authorList } = await session.testAgent.get('/v1/activity/workflow-runs').expect(200);

    expect(authorList.data).to.have.length(1);
    expect(authorList.data[0]).to.deep.include({ id: workflowRunId, subscriberId });
    expect(authorList.data[0]).to.not.have.property('redaction');
    expect(authorList).to.deep.equal(ownerList);
  });

  it('shows the Owner and an API key the real values, without a note', async () => {
    const { workflowRunId } = await seedRun();

    const { body: ownerView } = await session.testAgent.get(`/v1/activity/workflow-runs/${workflowRunId}`).expect(200);
    expect(ownerView.data.payload).to.deep.equal(PAYLOAD);
    expect(ownerView.data.overrides).to.deep.equal(OVERRIDES);
    expect(ownerView.data.steps[0].executionDetails[0].raw).to.equal(RAW);
    expect(ownerView.data).to.not.have.property('redaction');

    const { body: apiKeyView } = await session.testAgent
      .get(`/v1/activity/workflow-runs/${workflowRunId}`)
      .set('Authorization', apiKeyHeader(session))
      .expect(200);
    expect(apiKeyView.data.payload).to.deep.equal(PAYLOAD);
    expect(apiKeyView.data).to.not.have.property('redaction');
  });

  it('shows an Author the real values in Development', async () => {
    await session.switchToDevEnvironment();
    const { workflowRunId } = await seedRun();
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v1/activity/workflow-runs/${workflowRunId}`).expect(200);

    expect(body.data.payload).to.deep.equal(PAYLOAD);
    expect(body.data.steps[0].executionDetails[0].raw).to.equal(RAW);
    expect(body.data).to.not.have.property('redaction');
  });

  it('with "Sensitive fields only", hides only the keys that match the word list', async () => {
    await setHide(session, { payload: 'sensitive' });
    const { workflowRunId } = await seedRun();
    await signInAsAuthor(session);

    const { body } = await session.testAgent.get(`/v1/activity/workflow-runs/${workflowRunId}`).expect(200);

    expect(body.data.payload).to.deep.equal({ otp: H, orderId: 'A-1' });
    expect(body.data.overrides).to.deep.equal(OVERRIDES);
    expect(JSON.parse(body.data.steps[0].executionDetails[0].raw)).to.deep.equal({
      otp: H,
      messageId: 'provider-message-1',
    });
    expect(body.data.redaction.hidden).to.have.members(['payload.otp', 'steps.0.executionDetails.0.raw.otp']);
    expect(body.data.redaction.wholeBlocks).to.deep.equal([]);

    await signInAsOwner(session);
    const { body: ownerView } = await session.testAgent.get(`/v1/activity/workflow-runs/${workflowRunId}`).expect(200);
    expect(ownerView.data.payload).to.deep.equal(PAYLOAD);
  });
});
