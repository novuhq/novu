import {
  encryptCredentials,
  LogRepository,
  RequestLogRepository,
  RequestLogSourceEnum,
  TraceLogRepository,
} from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  AgentRepository,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  ConversationActivityRepository,
  ConversationParticipantTypeEnum,
  ConversationRepository,
  ConversationStatusEnum,
  EnvironmentRepository,
  ExecutionDetailsRepository,
  type HumanInteractionEntity,
  HumanInteractionRepository,
  IntegrationRepository,
  JobRepository,
  JobStatusEnum,
  MessageRepository,
  NotificationRepository,
  type NotificationTemplateEntity,
  NotificationTemplateRepository,
  SubscriberRepository,
} from '@novu/dal';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  ENDPOINT_TYPES,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  HumanInteractionKindEnum,
  HumanInteractionStatusEnum,
  StepTypeEnum,
} from '@novu/shared';
import { testServer, type UserSession } from '@novu/testing';
import { apiKeyHeader, createSessionWithHide } from '../../../../../e2e/data-privacy-hide';

/**
 * The organization the Author leak test (`author-leak-check.e2e-ee.ts`) calls the routes of: customer data in every
 * place Hide hides, each value holding a marker token.
 */

/** One token per customer value the seed stores: a response that holds a token shows that value. */
export const MARKERS = {
  firstName: 'zq9first',
  lastName: 'zq9last',
  email: 'zq9email',
  phone: 'zq9phone',
  avatar: 'zq9avatar',
  subscriberData: 'zq9data',
  credentials: 'zq9credential',
  payload: 'zq9payload',
  overrides: 'zq9override',
  stepResult: 'zq9raw',
  messageContent: 'zq9content',
  requestBody: 'zq9request',
  errorBody: 'zq9errorbody',
  trace: 'zq9trace',
  agentMessage: 'zq9agentmessage',
  conversationTitle: 'zq9title',
  conversationMetadata: 'zq9convmeta',
  agentQuestion: 'zq9question',
  contactAnswer: 'zq9answer',
  channelEndpoint: 'zq9endpoint',
  connectionWorkspace: 'zq9workspace',
  connectionToken: 'zq9token',
  waitingSender: 'zq9waitingsender',
  waitingSubject: 'zq9waitingsubject',
} as const;

/** The seeded subscriber's ID, which Hide keeps visible. */
const SUBSCRIBER_ID = 'leak-check-subscriber';
/** A second subscriber with the same details, for a route that deletes a subscriber after another one did. */
const CONTACT_ID = 'leak-check-contact';
/**
 * The relay's operator: the account owner as a subscriber. Their own name and Slack user are the team's data, not a
 * customer's, so they hold no markers.
 */
const OPERATOR_ID = 'leak-check-operator';
/**
 * The identifier of every seeded agent, conversation, interaction, topic, channel connection and channel endpoint, so
 * one `:identifier` names the seeded record on every route.
 */
const IDENTIFIER = 'leak-check';
/**
 * What a path parameter that names nothing seeded gets: the route's answer is checked for leaks only. Shaped like a
 * MongoDB ID, so a route that expects one answers 404 rather than 500.
 */
const UNSEEDED = '000000000000000000000000';

const subscriberRepository = new SubscriberRepository();
const integrationRepository = new IntegrationRepository();
const environmentRepository = new EnvironmentRepository();
const notificationRepository = new NotificationRepository();
const jobRepository = new JobRepository();
const executionDetailsRepository = new ExecutionDetailsRepository();
const messageRepository = new MessageRepository();
const agentRepository = new AgentRepository();
const agentIntegrationRepository = new AgentIntegrationRepository();
const conversationRepository = new ConversationRepository();
const conversationActivityRepository = new ConversationActivityRepository();
const channelEndpointRepository = new ChannelEndpointRepository();
const channelConnectionRepository = new ChannelConnectionRepository();
const humanInteractionRepository = new HumanInteractionRepository();
const notificationTemplateRepository = new NotificationTemplateRepository();

/** The seeded organization's session, and the seeded values the routes are called with. */
export type Seed = {
  session: UserSession;
  /** The value of each path parameter by name, and a few more values sample requests use, such as `contactId`. */
  params: Record<string, string>;
};

/**
 * One organization in Production with Hide on (all three options, payloads on "All fields"), and a customer value
 * holding a marker in every place Hide hides: two subscribers' details and credentials, a run's payload and overrides,
 * a step's result, a message's content, a request log, its trace and an error body, a conversation's title and
 * metadata, an agent's message and question, a contact's answer, the message waiting when a host first checked the
 * inbox and a channel endpoint. Customer data is stored through the repositories, as the worker would store it; what
 * holds none is created through the API, as the Owner, or with Production's API key where only an API key writes outside
 * Development.
 */
export async function seedOrganization(): Promise<Seed> {
  const session = await createSessionWithHide();
  const environmentId = session.environment._id;
  const organizationId = session.organization._id;
  const scope = { _environmentId: environmentId, _organizationId: organizationId };

  const slack = await integrationRepository.findOne({ ...scope, providerId: ChatProviderIdEnum.Slack });
  const spare = await integrationRepository.findOne({ ...scope, channel: ChannelTypeEnum.EMAIL });
  if (!slack || !spare) {
    throw new Error('The session creates a Slack and an email integration in Production; the seed needs both');
  }
  // An OAuth app, so the routes that start a Slack OAuth flow can build its URL.
  await integrationRepository.update(
    { ...scope, _id: slack._id },
    { $set: { credentials: encryptCredentials({ clientId: 'leak-check-client', secretKey: 'leak-check-secret' }) } }
  );

  // Setting up the human relay (Agent Inbox) creates the subscribers: the operator and two contacts.
  let relayAgentId = '';
  for (const subscriberId of [OPERATOR_ID, SUBSCRIBER_ID, CONTACT_ID]) {
    const { body } = await session.testAgent
      .post('/v1/human/setup')
      .send({ subscriberId, operator: subscriberId === OPERATOR_ID })
      .expect(200);
    relayAgentId = body.data.agentId;
    if (subscriberId !== OPERATOR_ID) {
      await subscriberRepository.update({ ...scope, subscriberId }, { $set: customerProfile(slack._id) });
    }
  }
  const subscriber = await subscriberRepository.findOne({ ...scope, subscriberId: SUBSCRIBER_ID });
  if (!subscriber) {
    throw new Error(`The relay setup didn't create the subscriber ${SUBSCRIBER_ID}`);
  }

  const { body: created } = await session.testAgent
    .post('/v2/workflows')
    .set('authorization', apiKeyHeader(session))
    .send({
      name: 'Leak check',
      workflowId: 'leak-check-workflow',
      source: 'editor',
      active: true,
      steps: [{ name: 'In-App Step', type: StepTypeEnum.IN_APP, controlValues: { body: 'Your order shipped' } }],
    })
    .expect(201);
  const workflow = await notificationTemplateRepository.findById(created.data._id, environmentId);
  if (!workflow) {
    throw new Error('The workflow the seed created is missing');
  }

  const { notification, message } = await seedRun(session, workflow, subscriber._id);
  const requestId = await seedRequestLog(session);

  const { body: agent } = await session.testAgent
    .post('/v1/agents')
    .set('authorization', apiKeyHeader(session))
    .send({ name: 'Leak check', identifier: IDENTIFIER })
    .expect(201);
  const agentId: string = agent.data._id;
  await agentIntegrationRepository.create({ ...scope, _agentId: agentId, _integrationId: slack._id });
  await agentIntegrationRepository.create({ ...scope, _agentId: relayAgentId, _integrationId: slack._id });
  await seedRelayThread(session, relayAgentId, slack._id);
  // The subscriber's Slack user, and the operator's, so the relay can reach the operator on Slack.
  for (const [identifier, subscriberId] of [
    [IDENTIFIER, SUBSCRIBER_ID],
    [OPERATOR_ID, OPERATOR_ID],
  ]) {
    await channelEndpointRepository.create({
      ...scope,
      identifier,
      integrationIdentifier: slack.identifier,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      subscriberId,
      contextKeys: [],
      type: ENDPOINT_TYPES.SLACK_USER,
      endpoint: {
        userId: subscriberId === OPERATOR_ID ? 'leak-check-operator' : `${MARKERS.channelEndpoint}-${subscriberId}`,
      },
    });
  }
  await channelConnectionRepository.create({
    ...scope,
    identifier: IDENTIFIER,
    integrationIdentifier: slack.identifier,
    providerId: ChatProviderIdEnum.Slack,
    channel: ChannelTypeEnum.CHAT,
    contextKeys: [],
    workspace: { id: 'W_LEAK_CHECK', name: MARKERS.connectionWorkspace },
    auth: { accessToken: `xoxb-${MARKERS.connectionToken}` },
  });

  await session.testAgent.post('/v2/topics').send({ key: IDENTIFIER, name: 'Leak check' }).expect(201);
  await session.testAgent
    .post(`/v2/topics/${IDENTIFIER}/subscriptions`)
    .send({ subscriberIds: [SUBSCRIBER_ID] })
    .expect(201);

  const { body: layout } = await session.testAgent
    .post('/v2/layouts')
    .set('authorization', apiKeyHeader(session))
    .send({ layoutId: IDENTIFIER, name: 'Leak check' })
    .expect(201);
  const development = await environmentRepository.findOne({ _organizationId: organizationId, name: 'Development' });

  return {
    session,
    params: {
      subscriberId: SUBSCRIBER_ID,
      externalSubscriberId: SUBSCRIBER_ID,
      contactId: CONTACT_ID,
      identifier: IDENTIFIER,
      conversationId: IDENTIFIER,
      topicKey: IDENTIFIER,
      agentId,
      integrationId: slack._id,
      integrationIdentifier: slack.identifier,
      providerOrIntegrationId: slack._id,
      spareIntegrationId: spare._id,
      providerId: ChatProviderIdEnum.Slack,
      channelType: ChannelTypeEnum.EMAIL,
      environmentId,
      targetEnvironmentId: development?._id ?? UNSEEDED,
      workflowId: workflow._id,
      workflowIdOrIdentifier: workflow._id,
      workflowIdentifier: workflow.triggers[0].identifier,
      templateId: workflow._id,
      templateIdOrIdentifier: workflow._id,
      stepId: workflow.steps[0].stepId ?? UNSEEDED,
      layoutId: layout.data._id,
      notificationId: notification._id,
      workflowRunId: notification._id,
      transactionId: notification.transactionId,
      messageId: message._id,
      requestId,
      parameter: 'global',
      actionType: 'primary',
      // An MCP server from the catalog.
      mcpId: 'linear',
      locale: 'en_US',
      // Parameters of routes that reach no customer data, or of records the seed has none of.
      address: UNSEEDED,
      changeId: UNSEEDED,
      configurationId: UNSEEDED,
      domain: UNSEEDED,
      eventId: UNSEEDED,
      handle: UNSEEDED,
      humanUserId: UNSEEDED,
      id: UNSEEDED,
      overrideId: UNSEEDED,
      resourceId: UNSEEDED,
      resourceType: UNSEEDED,
      tenantId: UNSEEDED,
      token: UNSEEDED,
      type: UNSEEDED,
      variableKey: UNSEEDED,
      version: UNSEEDED,
    },
  };
}

/** A subscriber's details and Slack credentials, each holding a marker. */
function customerProfile(slackIntegrationId: string) {
  return {
    firstName: MARKERS.firstName,
    lastName: MARKERS.lastName,
    email: `${MARKERS.email}@leak-check.dev`,
    phone: MARKERS.phone,
    avatar: `https://leak-check.dev/${MARKERS.avatar}.png`,
    data: { note: MARKERS.subscriberData },
    channels: [
      {
        _integrationId: slackIntegrationId,
        providerId: ChatProviderIdEnum.Slack,
        credentials: { webhookUrl: `https://hooks.leak-check.dev/${MARKERS.credentials}` },
      },
    ],
  };
}

/** A run of the workflow, its in-app step, the step's execution detail and its message, as the worker stores them. */
async function seedRun(session: UserSession, workflow: NotificationTemplateEntity, subscriberId: string) {
  const scope = { _environmentId: session.environment._id, _organizationId: session.organization._id };
  const payload = { note: MARKERS.payload };
  const overrides = { email: { subject: MARKERS.overrides } };

  const notification = await notificationRepository.create({
    ...scope,
    _templateId: workflow._id,
    _subscriberId: subscriberId,
    transactionId: `txn_${NotificationRepository.createObjectId()}`,
    channels: [StepTypeEnum.IN_APP],
    payload,
    overrides,
    to: { subscriberId: SUBSCRIBER_ID },
    topics: [],
  });
  const job = await jobRepository.create({
    ...scope,
    _templateId: workflow._id,
    _notificationId: notification._id,
    _subscriberId: subscriberId,
    _userId: session.user._id,
    subscriberId: SUBSCRIBER_ID,
    transactionId: notification.transactionId,
    type: StepTypeEnum.IN_APP,
    status: JobStatusEnum.COMPLETED,
    step: workflow.steps[0],
    providerId: 'novu',
    payload,
    overrides,
  });
  await executionDetailsRepository.create({
    ...scope,
    _jobId: job._id,
    _notificationId: notification._id,
    _notificationTemplateId: workflow._id,
    _subscriberId: subscriberId,
    providerId: 'novu',
    transactionId: notification.transactionId,
    channel: StepTypeEnum.IN_APP,
    detail: 'Message sent',
    source: ExecutionDetailsSourceEnum.INTERNAL,
    status: ExecutionDetailsStatusEnum.SUCCESS,
    isTest: false,
    isRetry: false,
    raw: JSON.stringify({ note: MARKERS.stepResult }),
  });
  const message = await messageRepository.create({
    ...scope,
    _templateId: workflow._id,
    _notificationId: notification._id,
    _subscriberId: subscriberId,
    _jobId: job._id,
    _messageTemplateId: workflow.steps[0]._templateId,
    templateIdentifier: workflow.triggers[0].identifier,
    transactionId: notification.transactionId,
    channel: ChannelTypeEnum.IN_APP,
    content: `Your order shipped ${MARKERS.messageContent}`,
    payload,
    seen: false,
    read: false,
  });

  return { notification, message };
}

/**
 * A Slack thread of the relay agent with the subscriber, holding the agent's message, a question the subscriber
 * answered, and what a host found waiting when it first checked the inbox.
 */
async function seedRelayThread(session: UserSession, relayAgentId: string, slackIntegrationId: string): Promise<void> {
  const environmentId = session.environment._id;
  const organizationId = session.organization._id;
  const scope = { _environmentId: environmentId, _organizationId: organizationId };
  const platformThreadId = 'slack:C1:leak-check';

  const conversation = await conversationRepository.create({
    ...scope,
    identifier: IDENTIFIER,
    _agentId: relayAgentId,
    participants: [
      { type: ConversationParticipantTypeEnum.SUBSCRIBER, id: SUBSCRIBER_ID },
      { type: ConversationParticipantTypeEnum.AGENT, id: relayAgentId },
    ],
    channels: [{ platform: 'slack', _integrationId: slackIntegrationId, platformThreadId }],
    status: ConversationStatusEnum.ACTIVE,
    title: `Refund for order 1042 ${MARKERS.conversationTitle}`,
    metadata: { orderNote: `Paid twice ${MARKERS.conversationMetadata}` },
    isDirectMessage: false,
    lastActivityAt: new Date().toISOString(),
  });
  await conversationActivityRepository.createAgentActivity({
    identifier: `act_${IDENTIFIER}`,
    conversationId: conversation._id,
    platform: 'slack',
    integrationId: slackIntegrationId,
    platformThreadId,
    agentId: relayAgentId,
    content: `Your refund is on its way ${MARKERS.agentMessage}`,
    environmentId,
    organizationId,
  });
  await humanInteractionRepository.create({
    ...scope,
    identifier: IDENTIFIER,
    kind: HumanInteractionKindEnum.ASK,
    status: HumanInteractionStatusEnum.ANSWERED,
    content: { cardChrome: { title: `Which plan do you pay for? ${MARKERS.agentQuestion}` } },
    subscriberIds: [SUBSCRIBER_ID],
    _agentId: relayAgentId,
    response: {
      type: 'text',
      text: `Enterprise, billed yearly ${MARKERS.contactAnswer}`,
      respondedBySubscriberId: SUBSCRIBER_ID,
      respondedAt: new Date().toISOString(),
    },
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  } satisfies Omit<HumanInteractionEntity, '_id' | 'createdAt' | 'updatedAt'>);
  const checkedAt = new Date().toISOString();
  await agentRepository.update(
    { ...scope, _id: relayAgentId },
    {
      $set: {
        'hosts.firstCheckedAt': checkedAt,
        'hosts.waitingMessage': {
          conversationId: IDENTIFIER,
          from: `Maya ${MARKERS.waitingSender}`,
          subject: `Refund for order 1042 ${MARKERS.waitingSubject}`,
          at: checkedAt,
          seenAt: checkedAt,
        },
      },
    }
  );
}

/**
 * A request log of a trigger whose body holds a marker, a trace of it whose raw data holds another, and a request log
 * of a failed trigger whose error body holds a third.
 */
async function seedRequestLog(session: UserSession): Promise<string> {
  const context = {
    organizationId: session.organization._id,
    environmentId: session.environment._id,
    userId: session.user._id,
  };
  const requestId = `req_${NotificationRepository.createObjectId()}`;
  const createdAt = LogRepository.formatDateTime64(new Date());

  const trigger = {
    id: requestId,
    user_id: session.user._id,
    environment_id: session.environment._id,
    organization_id: session.organization._id,
    transaction_id: 'txn-leak-check',
    status_code: 201,
    created_at: createdAt,
    path: '/v1/events/trigger',
    url: '/v1/events/trigger',
    url_pattern: '/v1/events/trigger',
    hostname: 'api.novu.co',
    method: 'POST',
    ip: '127.0.0.1',
    user_agent: 'node',
    request_body: JSON.stringify({ name: 'order-shipped', payload: { note: MARKERS.requestBody } }),
    response_body: JSON.stringify({ data: { acknowledged: true } }),
    auth_type: 'ApiKey',
    duration_ms: 42,
    source: RequestLogSourceEnum.HTTP,
    api_key_last4: 'abcd',
  };
  await testServer.getService(RequestLogRepository).create(trigger, context);
  // A trigger that failed: Hide hides an error body by its own rule, apart from the trigger's response.
  await testServer.getService(RequestLogRepository).create(
    {
      ...trigger,
      id: `req_${NotificationRepository.createObjectId()}`,
      transaction_id: 'txn-leak-check-failed',
      status_code: 422,
      request_body: JSON.stringify({ name: 'order-shipped', to: SUBSCRIBER_ID }),
      response_body: JSON.stringify({ statusCode: 422, message: `${MARKERS.errorBody} is not a valid email` }),
    },
    context
  );
  await testServer.getService(TraceLogRepository).createRequest([
    {
      created_at: createdAt,
      organization_id: session.organization._id,
      environment_id: session.environment._id,
      user_id: session.user._id,
      subscriber_id: '',
      external_subscriber_id: '',
      raw_data: JSON.stringify({ note: MARKERS.trace }),
      entity_id: requestId,
      workflow_run_identifier: '',
      workflow_id: '',
      provider_id: '',
      event_type: 'request_received',
      title: 'Request received',
      status: 'success',
      message: '',
    },
  ]);

  return requestId;
}
