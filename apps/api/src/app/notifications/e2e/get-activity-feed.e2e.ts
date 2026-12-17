import { Novu } from '@novu/api';
import { ActivityNotificationResponseDto, ChannelTypeEnum } from '@novu/api/models/components';
import {
  NotificationRepository,
  NotificationTemplateEntity,
  NotificationTemplateRepository,
  SubscriberRepository,
} from '@novu/dal';
import { CreateWorkflowDto, StepTypeEnum, WorkflowCreationSourceEnum, WorkflowResponseDto } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { initNovuClassSdk } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';

describe('Get activity feed - /notifications (GET) #novu-v2', async () => {
  let session: UserSession;
  let template: NotificationTemplateEntity;
  let smsOnlyTemplate: NotificationTemplateEntity;
  let subscriberId: string;
  let novuClient: Novu;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    template = await session.createTemplate();
    smsOnlyTemplate = await session.createChannelTemplate(StepTypeEnum.SMS);
    subscriberId = SubscriberRepository.createObjectId();
    novuClient = initNovuClassSdk(session);

    await session.testAgent
      .post('/v1/widgets/session/initialize')
      .send({
        applicationIdentifier: session.environment.identifier,
        subscriberId,
        firstName: 'Test',
        lastName: 'User',
        email: 'test@example.com',
      })
      .expect(201);
  });

  it('should get the current activity feed of user', async () => {
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: { firstName: 'Test' },
    });

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: { firstName: 'Test' },
    });

    await session.waitForJobCompletion(template._id);
    const body = await novuClient.notifications.list({ page: 0 });
    const activities = body.result;

    expect(activities.hasMore).to.equal(false);
    expect(activities.data.length, JSON.stringify(body.result)).to.equal(2);
    const activity = activities.data[0];
    if (!activity || !activity.template || !activity.subscriber) {
      throw new Error(`must have activity${JSON.stringify(activity)}`);
    }
    expect(activity.template.name).to.equal(template.name);
    expect(activity.template.id).to.equal(template._id);
    expect(activity.subscriber.firstName).to.equal('Test');
    expect(activity.channels).to.be.ok;
    expect(activity.channels).to.include.oneOf(Object.keys(ChannelTypeEnum).map((i) => ChannelTypeEnum[i]));
  });

  it('should filter by more than 20 subscriberIds', async () => {
    const subscriberOutsideFilter = SubscriberRepository.createObjectId();

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: { firstName: 'Test' },
    });
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberOutsideFilter,
      payload: { firstName: 'Test' },
    });

    await session.waitForJobCompletion(template._id);

    // Above 20 items the API's query parser (qs) returns an index-keyed object instead of an array.
    const subscriberIds = [...Array.from({ length: 24 }, () => SubscriberRepository.createObjectId()), subscriberId];
    const query = subscriberIds.map((id) => `subscriberIds=${encodeURIComponent(id)}`).join('&');
    const { body } = await session.testAgent.get(`/v1/notifications?page=0&${query}`).expect(200);
    const { body: unfiltered } = await session.testAgent.get('/v1/notifications?page=0').expect(200);

    expect(unfiltered.data.length).to.equal(2);
    expect(body.data.length).to.equal(1);
    expect(body.data[0].subscriber.subscriberId).to.equal(subscriberId);
  });

  it('should reject more than 100 subscriberIds with a validation error', async () => {
    const subscriberIds = Array.from({ length: 101 }, () => SubscriberRepository.createObjectId());
    const query = subscriberIds.map((id) => `subscriberIds=${id}`).join('&');
    const { body } = await session.testAgent.get(`/v1/notifications?page=0&${query}`).expect(422);

    expect(JSON.stringify(body)).to.contain('subscriberIds accepts at most 100 values');
  });

  it('should list notifications when the subscriber has no phone number', async () => {
    await novuClient.subscribers.patch({ phone: null }, subscriberId);

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: { firstName: 'Test' },
    });

    await session.waitForJobCompletion(template._id);
    const body = await novuClient.notifications.list({ page: 0, subscriberIds: [subscriberId] });
    const activity = body.result.data[0];

    expect(body.result.data.length).to.equal(1);
    expect(activity?.subscriber?.subscriberId).to.equal(subscriberId);
    expect(activity?.subscriber?.phone).to.equal(null);
  });

  it('should filter by channel', async () => {
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: { firstName: 'Test' },
    });

    await novuClient.trigger({
      workflowId: smsOnlyTemplate.triggers[0].identifier,
      to: subscriberId,
      payload: {
        firstName: 'Test',
      },
    });

    await novuClient.trigger({
      workflowId: smsOnlyTemplate.triggers[0].identifier,
      to: subscriberId,
      payload: {
        firstName: 'Test',
      },
    });

    await session.waitForJobCompletion([template._id, smsOnlyTemplate._id]);
    await novuClient.notifications.list({ page: 0, transactionId: ChannelTypeEnum.Sms });

    const body = await novuClient.notifications.list({ page: 0, channels: [ChannelTypeEnum.Sms] });
    const activities = body.result;

    expect(activities.hasMore).to.equal(false);
    expect(activities.data.length).to.equal(2);
    const activity = activities.data[0];
    if (!activity || !activity.template || !activity.subscriber) {
      throw new Error('must have activity');
    }

    expect(activity.template?.name).to.equal(smsOnlyTemplate.name);
    expect(activity.channels).to.include(ChannelTypeEnum.Sms);
  });

  it('should filter by templateId', async () => {
    await novuClient.trigger({
      workflowId: smsOnlyTemplate.triggers[0].identifier,
      to: subscriberId,
      payload: {
        firstName: 'Test',
      },
    });

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: { firstName: 'Test' },
    });

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: { firstName: 'Test' },
    });
    await session.waitForJobCompletion(template._id);
    const body = await novuClient.notifications.list({ page: 0, templates: [template._id] });
    const activities = body.result;

    expect(activities.hasMore).to.equal(false);
    expect(activities.data.length).to.equal(2);

    expect(getActivity(activities.data, 0).template?.id).to.equal(template._id);
    expect(getActivity(activities.data, 1).template?.id).to.equal(template._id);
  });
  function getActivity(
    activities: Array<ActivityNotificationResponseDto>,
    index: number
  ): ActivityNotificationResponseDto {
    const activity = activities[index];
    if (!activity || !activity.template || !activity.subscriber) {
      throw new Error('must have activity');
    }

    return activity;
  }

  it('should filter by email', async () => {
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: {
        subscriberId: SubscriberRepository.createObjectId(),
        email: 'test@email.coms',
      },
      payload: {
        firstName: 'Test',
      },
    });
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: {
        subscriberId: SubscriberRepository.createObjectId(),
      },
      payload: {
        firstName: 'Test',
      },
    });

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: SubscriberRepository.createObjectId(),
      payload: {
        firstName: 'Test',
      },
    });

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: SubscriberRepository.createObjectId(),
      payload: {
        firstName: 'Test',
      },
    });

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: {
        firstName: 'Test',
      },
    });

    await session.waitForJobCompletion(template._id);
    const activities = (await novuClient.notifications.list({ page: 0, emails: ['test@email.coms'] })).result.data;

    expect(activities.length).to.equal(1);
    expect(getActivity(activities, 0).template?.id).to.equal(template._id);
  });

  it('should filter by subscriberId', async () => {
    const subscriberIdToCreate = `${SubscriberRepository.createObjectId()}some-test`;

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: {
        subscriberId: subscriberIdToCreate,
        email: 'test@email.coms',
      },
      payload: {
        firstName: 'Test',
      },
    });
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: SubscriberRepository.createObjectId(),
      payload: {
        firstName: 'Test',
      },
    });

    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: SubscriberRepository.createObjectId(),
      payload: {
        firstName: 'Test',
      },
    });
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      payload: {
        firstName: 'Test',
      },
    });

    await session.waitForJobCompletion(template._id);
    const { result } = await novuClient.notifications.list({ page: 0, subscriberIds: [subscriberIdToCreate] });
    const activities = result.data;

    expect(activities.length).to.equal(1);
    expect(activities[0].template?.id, JSON.stringify(template)).to.equal(template._id);
  });

  it('should return with deleted workflow and subscriber data', async () => {
    const notificationTemplateRepository = new NotificationTemplateRepository();
    const subscriberRepository = new SubscriberRepository();
    const templateToDelete = await session.createTemplate();
    const subscriberIdToDelete = `${SubscriberRepository.createObjectId()}`;

    await novuClient.trigger({
      workflowId: templateToDelete.triggers[0].identifier,
      to: subscriberIdToDelete,
      payload: { firstName: 'Test' },
    });

    await session.waitForJobCompletion(templateToDelete._id);

    await notificationTemplateRepository.delete({ _id: templateToDelete._id, _environmentId: session.environment._id });
    const subscriberToDelete = await subscriberRepository.findOne({
      subscriberId: subscriberIdToDelete,
      _environmentId: session.environment._id,
    });
    await subscriberRepository.delete({ _id: subscriberToDelete?._id, _environmentId: session.environment._id });

    const body = await novuClient.notifications.list({ page: 0 });
    const activities = body.result;

    expect(activities.hasMore).to.equal(false);
    expect(activities.data.length, JSON.stringify(body.result)).to.equal(1);
    const activity = activities.data[0];

    expect(activity.template).to.be.undefined;
    expect(activity.subscriber).to.be.undefined;
    expect(activity.channels).to.be.ok;
    expect(activity.channels).to.include.oneOf(Object.keys(ChannelTypeEnum).map((i) => ChannelTypeEnum[i]));
  });

  it('should filter by contextKeys', async () => {
    const workflowBody: CreateWorkflowDto = {
      name: 'Test Context Workflow',
      workflowId: 'test-context-workflow-notifications',
      __source: WorkflowCreationSourceEnum.DASHBOARD,
      steps: [
        {
          type: StepTypeEnum.IN_APP,
          name: 'Test Step',
          controlValues: {
            subject: 'Test Subject',
            body: 'Test Body',
          },
        },
      ],
    };

    const workflowResponse = await session.testAgent.post('/v2/workflows').send(workflowBody);
    expect(workflowResponse.status).to.equal(201);
    const workflow: WorkflowResponseDto = workflowResponse.body.data;

    await novuClient.trigger({
      workflowId: workflow.workflowId,
      to: subscriberId,
      payload: {},
      context: { projectId: 'project-alpha' },
    });

    await novuClient.trigger({
      workflowId: workflow.workflowId,
      to: subscriberId,
      payload: {},
      context: { projectId: 'project-beta' },
    });

    await session.waitForWorkflowQueueCompletion();
    await session.waitForSubscriberQueueCompletion();
    await session.waitForStandardQueueCompletion();
    await session.waitForJobCompletion(workflow._id);

    // Test 1: No contextKeys filter - should return all notifications
    let body = await novuClient.notifications.list({ page: 0 });
    expect(body.result.data.length).to.be.equal(2);

    // Test 2: Filter by specific context - should return only matching notification
    body = await novuClient.notifications.list({ page: 0, contextKeys: ['projectId:project-alpha'] });
    expect(body.result.data.length).to.be.equal(1);
    expect(body.result.data[0].template?.id).to.equal(workflow._id);
    expect(body.result.data[0].contextKeys).to.deep.equal(['projectId:project-alpha']);

    // Test 3: Filter by different context - should return only matching notification
    body = await novuClient.notifications.list({ page: 0, contextKeys: ['projectId:project-beta'] });
    expect(body.result.data.length).to.be.equal(1);
    expect(body.result.data[0].template?.id).to.equal(workflow._id);
    expect(body.result.data[0].contextKeys).to.deep.equal(['projectId:project-beta']);
  });

  it('lists the values Filter replaced in a run, and nothing for a run whose values are still real', async () => {
    const createRun = (payload: Record<string, unknown>) =>
      new NotificationRepository().create({
        _environmentId: session.environment._id,
        _organizationId: session.organization._id,
        _templateId: template._id,
        _subscriberId: SubscriberRepository.createObjectId(),
        transactionId: `txn_${NotificationRepository.createObjectId()}`,
        payload,
        topics: [],
        channels: [StepTypeEnum.IN_APP],
        sensitiveFields: ['otp'],
      });
    const filteredRun = await createRun({ otp: '[filtered]', name: 'Ada' });
    const realRun = await createRun({ otp: '123456' });

    const { body } = await session.testAgent
      .get('/v1/notifications')
      .query({ transactionId: [filteredRun.transactionId, realRun.transactionId] })
      .expect(200);
    const redactionOf = (runId: string) => body.data.find((item: { _id: string }) => item._id === runId)?.redaction;

    expect(redactionOf(filteredRun._id)).to.deep.equal({
      hidden: [],
      wholeBlocks: [],
      filtered: [{ path: 'payload.otp', word: 'otp' }],
    });
    expect(redactionOf(realRun._id)).to.equal(undefined);
  });
});
