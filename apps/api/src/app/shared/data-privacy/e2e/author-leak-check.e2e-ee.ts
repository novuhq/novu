import {
  encryptCredentials,
  LogRepository,
  RequestLogRepository,
  RequestLogSourceEnum,
  TraceLogRepository,
} from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  ConversationActivityRepository,
  ConversationParticipantTypeEnum,
  ConversationRepository,
  ConversationStatusEnum,
  EnvironmentRepository,
  ExecutionDetailsRepository,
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
import { expect } from 'chai';
import {
  createSessionWithHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../../e2e/data-privacy-hide';
import { LEAK_CHECK_REQUESTS, LEAK_CHECK_SKIPS, type LeakCheckRequest } from './leak-check-requests';
import { classifyRoutes, type LeakCheckRoute, listMountedRoutes } from './leak-check-routes';

/** One token per customer value the seed stores: a response that holds a token shows that value. */
const MARKERS = {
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
  trace: 'zq9trace',
  agentMessage: 'zq9agentmessage',
  contactAnswer: 'zq9answer',
  channelEndpoint: 'zq9endpoint',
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

/** Long enough for any route that answers, short enough that a stream or a long poll can't hold up the run. */
const REQUEST_TIMEOUT_MS = 5_000;
/** Reads are independent of each other, so a few run at once to keep the run short. */
const READ_CONCURRENCY = 6;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/**
 * Writes run in this order, so a route that deletes seeded records runs after the ones that read or change them; and
 * for each method the deepest paths first, so `/subscribers/:subscriberId/notifications/:notificationId` deletes the
 * notification before `/subscribers/:subscriberId` deletes the subscriber.
 */
const WRITE_ORDER = ['POST', 'PUT', 'PATCH', 'DELETE'];

/** Mounted routes no controller serves, with what mounts them. */
const NOT_CONTROLLER_ROUTES: [RegExp, string][] = [
  [/^GET \/(api|openapi(\.sdk)?)([-./]|$)/, 'the OpenAPI documents and Swagger UI'],
  [/^[A-Z-]+ \/\{\*path\}$/, 'middleware Nest mounts on every path'],
  [/^POST \/clerk\/organization$/, 'the Enterprise auth module’s middleware for Clerk'],
];

const subscriberRepository = new SubscriberRepository();
const integrationRepository = new IntegrationRepository();
const environmentRepository = new EnvironmentRepository();
const notificationRepository = new NotificationRepository();
const jobRepository = new JobRepository();
const executionDetailsRepository = new ExecutionDetailsRepository();
const messageRepository = new MessageRepository();
const agentIntegrationRepository = new AgentIntegrationRepository();
const conversationRepository = new ConversationRepository();
const conversationActivityRepository = new ConversationActivityRepository();
const channelEndpointRepository = new ChannelEndpointRepository();
const channelConnectionRepository = new ChannelConnectionRepository();
const humanInteractionRepository = new HumanInteractionRepository();
const notificationTemplateRepository = new NotificationTemplateRepository();

type Seed = {
  session: UserSession;
  /** The value of each path parameter by name, and a few more values sample requests use, such as `contactId`. */
  params: Record<string, string>;
};

/**
 * What a route answered: its status, or `timeout` or `failed: <why>` when it didn't answer, and its body and headers as
 * one text to search.
 */
type Answer = { status: number | string; text: string };
type Call = { route: LeakCheckRoute; answer: Answer };

/**
 * Hide applies in Production to members who are neither Owners nor Admins, while Data privacy is on. One organization is
 * seeded with a customer value in every place Hide hides, each holding a marker token; then every route an Author can
 * call is called, and no marker may come back. The Owner calls the same GET routes first, to prove the seed reaches them.
 */
describe('Author leak check - every route an Author can call shows no customer value under Hide #novu-v2', function () {
  // Hundreds of calls, each capped at REQUEST_TIMEOUT_MS.
  this.timeout(5 * 60_000);
  useDataPrivacyEnv({
    IS_TRACE_LOGS_ENABLED: 'true',
    IS_CONVERSATIONAL_AGENTS_ENABLED: 'true',
    IS_AGENT_SETUP_ONBOARDING_ENABLED: 'true',
  });

  let seeding: Promise<Seed> | undefined;
  let authorPass: Promise<Call[]> | undefined;
  let seed: Seed;

  // After useDataPrivacyEnv's hook, so the first test seeds with Data privacy on; the others reuse the seed.
  beforeEach(async () => {
    seeding ??= seedOrganization();
    seed = await seeding;
  });

  it('lists every mounted route with the controller method that serves it', () => {
    const { routes, notRebuilt, notMounted } = listMountedRoutes((token) => testServer.getService(token));
    const keys = new Set(routes.map((route) => route.key));

    expect(notMounted, 'routes rebuilt from the controllers that the router does not hold').to.deep.equal([]);
    expect(
      notRebuilt.filter((key) => !NOT_CONTROLLER_ROUTES.some(([pattern]) => pattern.test(key))),
      'mounted routes no controller method accounts for'
    ).to.deep.equal([]);
    expect(
      [...Object.keys(LEAK_CHECK_REQUESTS), ...Object.keys(LEAK_CHECK_SKIPS)].filter((key) => !keys.has(key)),
      'leak-check-requests.ts names routes the API no longer mounts: remove them'
    ).to.deep.equal([]);
    expect(
      Object.keys(LEAK_CHECK_REQUESTS).filter((key) => key in LEAK_CHECK_SKIPS),
      'routes with both a sample request and a skip reason: keep one'
    ).to.deep.equal([]);
  });

  it('shows the Owner every seeded value on some GET route, so the seed reaches the routes', async () => {
    await signInAsOwner(seed.session);
    const calls = await callAll(seed, listRoutes().reads, READ_CONCURRENCY);

    const shown = new Set(calls.flatMap(({ answer }) => findMarkers(answer)));
    const unseen = Object.values(MARKERS).filter((marker) => !shown.has(marker));

    expect(unseen, `the seed didn't reach the routes: ${unseen.join(', ')}`).to.deep.equal([]);
  });

  it('shows an Author no seeded value on any route, at any status', async () => {
    authorPass ??= runAuthorPass(seed);
    const calls = await authorPass;

    const leaks = calls.flatMap(({ route, answer }) => {
      const markers = findMarkers(answer);
      const where = `${route.key} (${route.handler}) answered ${answer.status}`;

      return markers.length ? [`${where} with ${markers.join(', ')}: ${excerpt(answer.text, markers[0])}`] : [];
    });

    expect(leaks, 'customer values an Author can see').to.deep.equal([]);
  });

  it('gets an answer it can check from every route that can reach customer data', async () => {
    authorPass ??= runAuthorPass(seed);
    const calls = await authorPass;

    const unproven = calls.flatMap(({ route, answer }) => {
      if (typeof answer.status === 'string') {
        const why = answer.status === 'timeout' ? `didn't answer in ${REQUEST_TIMEOUT_MS} ms` : answer.status;

        return [`${route.key} (${route.handler}) ${why}: add a reason to LEAK_CHECK_SKIPS`];
      }

      if (!route.reach || isAccepted(route, answer.status)) {
        return [];
      }

      const fix = isRead(route)
        ? 'add a query to LEAK_CHECK_REQUESTS, seed what it reads or add a reason to LEAK_CHECK_SKIPS'
        : 'add a sample request to LEAK_CHECK_REQUESTS or a reason to LEAK_CHECK_SKIPS';

      return [`${route.key} (${route.handler}) answered ${answer.status}: ${fix}`];
    });

    expect(unproven, 'routes that can reach customer data, with no answer that proves they hide it').to.deep.equal([]);
  });
});

/**
 * The routes the test calls: GET routes, all of them, and write routes that can reach customer data and aren't marked
 * (a marked route masks its response with its redactor). Routes of exempt controllers and skipped routes aren't called.
 */
function listRoutes(): { reads: LeakCheckRoute[]; writes: LeakCheckRoute[] } {
  const routes = classifyRoutes(listMountedRoutes((token) => testServer.getService(token)).routes).filter(
    (route) => !route.exempt && !(route.key in LEAK_CHECK_SKIPS)
  );
  const depth = (route: LeakCheckRoute) => route.path.split('/').length;
  const byWriteOrder = (left: LeakCheckRoute, right: LeakCheckRoute) =>
    WRITE_ORDER.indexOf(left.method) - WRITE_ORDER.indexOf(right.method) || depth(right) - depth(left);

  return {
    reads: routes.filter(isRead),
    writes: routes.filter((route) => !isRead(route) && route.reach && !route.marked).sort(byWriteOrder),
  };
}

/** Every GET route, then the write routes, POST to DELETE, as an Author. */
async function runAuthorPass(seed: Seed): Promise<Call[]> {
  await signInAsAuthor(seed.session);
  const { reads, writes } = listRoutes();

  return [...(await callAll(seed, reads, READ_CONCURRENCY)), ...(await callAll(seed, writes, 1))];
}

function isRead(route: LeakCheckRoute): boolean {
  return READ_METHODS.has(route.method);
}

/** A read proves itself by answering or refusing; a write also by refusing an Author who may not make it. */
function isAccepted(route: LeakCheckRoute, status: number): boolean {
  const succeeded = status >= 200 && status < 300;

  return isRead(route) ? succeeded || status === 403 : succeeded || status === 401 || status === 403;
}

async function callAll(seed: Seed, routes: LeakCheckRoute[], concurrency: number): Promise<Call[]> {
  const calls: Call[] = [];
  let next = 0;
  const worker = async () => {
    while (next < routes.length) {
      const route = routes[next];
      next += 1;
      calls.push({ route, answer: await call(seed, route) });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  return calls;
}

/** Calls a route with its path parameters filled in and its sample request, if it has one. */
async function call(seed: Seed, route: LeakCheckRoute): Promise<Answer> {
  const sample: LeakCheckRequest = fillSample(LEAK_CHECK_REQUESTS[route.key] ?? {}, seed.params, route);
  const agent = seed.session.testAgent;
  const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options' | 'head';
  const path = fillPath(route, { ...seed.params, ...sample.params });
  let request = agent[method](path).timeout({ deadline: REQUEST_TIMEOUT_MS });
  if (sample.query) {
    request = request.query(sample.query);
  }
  if (!isRead(route)) {
    request = request.send(sample.body ?? {});
  }

  try {
    const response = await request;

    return { status: response.status, text: `${responseBody(response)}\n${JSON.stringify(response.headers)}` };
  } catch (error) {
    const failure = error as { timeout?: number; message?: string };

    return { status: failure.timeout ? 'timeout' : `failed: ${failure.message}`, text: '' };
  }
}

/** The body as text; a binary body, such as an image, as UTF-8. */
function responseBody(response: { text?: string; body?: unknown }): string {
  if (typeof response.text === 'string') {
    return response.text;
  }

  return Buffer.isBuffer(response.body) ? response.body.toString('utf8') : JSON.stringify(response.body ?? '');
}

/** The route's path with each `:param` replaced by its seeded value; a parameter with none fails the test. */
function fillPath(route: LeakCheckRoute, params: Record<string, string>): string {
  return route.path.replace(/[:*](\w+)/g, (_, name: string) => encodeURIComponent(paramValue(name, params, route)));
}

/** A sample request with each `:name` string replaced by the seeded value `name`. */
function fillSample<T>(value: T, params: Record<string, string>, route: LeakCheckRoute): T {
  if (typeof value === 'string') {
    const param = /^:(\w+)$/.exec(value)?.[1];

    return (param ? paramValue(param, params, route) : value) as T;
  }

  if (Array.isArray(value)) {
    return value.map((item) => fillSample(item, params, route)) as T;
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillSample(item, params, route)])) as T;
  }

  return value;
}

function paramValue(name: string, params: Record<string, string>, route: LeakCheckRoute): string {
  const value = params[name];
  if (value === undefined) {
    throw new Error(`${route.key} (${route.handler}) needs :${name}, which the seed doesn't name: add it to the seed`);
  }

  return value;
}

/** The markers in an answer, case-insensitive. */
function findMarkers(answer: Answer): string[] {
  const text = answer.text.toLowerCase();

  return Object.values(MARKERS).filter((marker) => text.includes(marker));
}

function excerpt(text: string, marker: string): string {
  const at = text.toLowerCase().indexOf(marker);

  return `…${text.slice(Math.max(0, at - 120), at + marker.length + 60)}…`;
}

/**
 * One organization in Production with Hide on (all three options, payloads on "All fields"), and a customer value
 * holding a marker in every place Hide hides: two subscribers' details and credentials, a run's payload and overrides,
 * a step's result, a message's content, a request log and its trace, an agent's message, a contact's answer and a
 * channel endpoint. Customer data is stored through the repositories, as the worker would store it; what holds none is
 * created through the API, as the Owner.
 */
async function seedOrganization(): Promise<Seed> {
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
    workspace: { id: 'W_LEAK_CHECK', name: 'Leak check' },
    auth: { accessToken: 'xoxb-leak-check' },
  });

  await session.testAgent.post('/v2/topics').send({ key: IDENTIFIER, name: 'Leak check' }).expect(201);
  await session.testAgent
    .post(`/v2/topics/${IDENTIFIER}/subscriptions`)
    .send({ subscriberIds: [SUBSCRIBER_ID] })
    .expect(201);

  const { body: layout } = await session.testAgent
    .post('/v2/layouts')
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
 * A Slack thread of the relay agent with the subscriber, holding the agent's message, and a question the subscriber
 * answered.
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
    title: 'Leak check',
    metadata: {},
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
    content: { cardChrome: { title: 'Which plan do you pay for?' } },
    subscriberIds: [SUBSCRIBER_ID],
    _agentId: relayAgentId,
    response: {
      type: 'text',
      text: `Enterprise, billed yearly ${MARKERS.contactAnswer}`,
      respondedBySubscriberId: SUBSCRIBER_ID,
      respondedAt: new Date().toISOString(),
    },
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  } as never);
}

/** A request log of a trigger whose body holds a marker, and a trace of it whose raw data holds another. */
async function seedRequestLog(session: UserSession): Promise<string> {
  const context = {
    organizationId: session.organization._id,
    environmentId: session.environment._id,
    userId: session.user._id,
  };
  const requestId = `req_${NotificationRepository.createObjectId()}`;
  const createdAt = LogRepository.formatDateTime64(new Date());

  await session.testServer?.getService(RequestLogRepository).create(
    {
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
    },
    context
  );
  await session.testServer?.getService(TraceLogRepository).createRequest([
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
