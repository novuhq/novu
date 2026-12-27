import { Novu } from '@novu/api';
import {
  CreateSlackChannelEndpointDto,
  CreateTelegramChatEndpointDto,
  CreateWebexPersonEndpointDto,
  CreateWebexRoomEndpointDto,
  CreateWebhookEndpointDto,
} from '@novu/api/models/components';
import { ChannelEndpointRepository, IntegrationRepository } from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import {
  createConnection,
  createSlackIntegration,
  createSubscribersService,
  createWebexIntegration,
  setupChannelTests,
} from '../../channel-connections/e2e/helpers/channel-helpers';
import { expectSdkExceptionGeneric, expectSdkZodError } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';
import { createGrafanaIntegration, VALID_GRAFANA_WEBHOOK_URL } from './helpers/grafana-helpers';
import { createOpsgenieIntegration, VALID_OPSGENIE_API_KEY } from './helpers/opsgenie-helpers';
import { createPagerDutyIntegration, VALID_PAGERDUTY_ROUTING_KEY } from './helpers/pagerduty-helpers';
import { createToolWebhookIntegration, VALID_TOOL_WEBHOOK_URL } from './helpers/tool-webhook-helpers';

const integrationRepository = new IntegrationRepository();
const channelEndpointRepository = new ChannelEndpointRepository();

async function createTelegramIntegration(session: UserSession) {
  return integrationRepository.create({
    _organizationId: session.organization._id,
    _environmentId: session.environment._id,
    providerId: ChatProviderIdEnum.Telegram,
    channel: ChannelTypeEnum.CHAT,
    credentials: {},
    active: true,
    identifier: `telegram-${Date.now()}`,
  });
}

async function createLineIntegration(session: UserSession) {
  return integrationRepository.create({
    _organizationId: session.organization._id,
    _environmentId: session.environment._id,
    providerId: ChatProviderIdEnum.Line,
    channel: ChannelTypeEnum.CHAT,
    credentials: { apiToken: 'test-line-channel-access-token' },
    active: true,
    identifier: `line-${Date.now()}`,
  });
}

describe('Create Channel Endpoint - /channel-endpoints (POST) #novu-v2', () => {
  let session: UserSession;
  let novuClient: Novu;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    novuClient = setupChannelTests(session);
  });

  it('should create Slack channel endpoint with connection', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();
    const connection = await createConnection(novuClient, integration.identifier, subscriber.subscriberId);

    const createDto: CreateSlackChannelEndpointDto = {
      integrationIdentifier: integration.identifier,
      connectionIdentifier: connection.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.SLACK_CHANNEL,
      endpoint: {
        channelId: 'C123456789',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.identifier).to.be.a('string');
    expect(result.integrationIdentifier).to.equal(integration.identifier);
    expect(result.connectionIdentifier).to.equal(connection.identifier);
    expect(result.subscriberId).to.equal(subscriber.subscriberId);
    expect(result.type).to.equal(ENDPOINT_TYPES.SLACK_CHANNEL);
    expect((result.endpoint as { channelId: string }).channelId).to.equal('C123456789');
  });

  it('should create webhook endpoint without connection', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const createDto: CreateWebhookEndpointDto = {
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: {
        url: 'https://example.com/webhook',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.type).to.equal(ENDPOINT_TYPES.WEBHOOK);
    expect((result.endpoint as { url: string }).url).to.equal('https://example.com/webhook');
    expect(result.connectionIdentifier).to.be.null;
  });

  it('should create endpoint with context', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const createDto: CreateWebhookEndpointDto = {
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      context: {
        tenant: 'acme-corp',
      },
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: {
        url: 'https://acme.com/webhook',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.contextKeys).to.be.an('array').that.is.not.empty;
    expect(result.contextKeys.some((key) => key.startsWith('tenant:'))).to.be.true;
  });

  it('should create endpoint with custom identifier', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const customIdentifier = 'custom-endpoint-123';

    const createDto: CreateWebhookEndpointDto = {
      identifier: customIdentifier,
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: {
        url: 'https://example.com/webhook',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.identifier).to.equal(customIdentifier);
  });

  it('should fail when integration does not exist', async () => {
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const createDto: CreateWebhookEndpointDto = {
      integrationIdentifier: 'non-existent-integration',
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: {
        url: 'https://example.com/webhook',
      },
    };

    const { error } = await expectSdkExceptionGeneric(() => novuClient.channelEndpoints.create(createDto));

    expect(error).to.exist;
    expect(error?.name).to.equal('ErrorDto');
  });

  it('should fail with 404 when the subscriber does not exist and createSubscriberIfMissing is not set', async () => {
    const integration = await createSlackIntegration(session);

    // Raw HTTP: the regenerated SDK types are not required for this flag test.
    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: 'ghost-subscriber-404',
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: { url: 'https://example.com/webhook' },
    });

    expect(res.status).to.equal(404);
    expect(res.body.message).to.include('Subscriber not found: ghost-subscriber-404');
    expect(res.body.message).to.include('createSubscriberIfMissing');
  });

  it('should create the subscriber on the fly when createSubscriberIfMissing is true', async () => {
    const integration = await createSlackIntegration(session);
    const subscriberId = `jit-subscriber-${Date.now()}`;

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId,
      createSubscriberIfMissing: true,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: { url: 'https://example.com/webhook' },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.subscriberId).to.equal(subscriberId);

    const subscriberRes = await session.testAgent.get(`/v1/subscribers/${subscriberId}`);
    expect(subscriberRes.status).to.equal(200);
    expect(subscriberRes.body.data.subscriberId).to.equal(subscriberId);
  });

  it('should not modify an existing subscriber when createSubscriberIfMissing is true', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber({ firstName: 'Original' });

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      createSubscriberIfMissing: true,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: { url: 'https://example.com/webhook' },
    });

    expect(res.status).to.equal(201);

    const subscriberRes = await session.testAgent.get(`/v1/subscribers/${subscriber.subscriberId}`);
    expect(subscriberRes.status).to.equal(200);
    expect(subscriberRes.body.data.firstName).to.equal('Original');
  });

  it('should fail when subscriberId is missing', async () => {
    const integration = await createSlackIntegration(session);

    const createDto = {
      integrationIdentifier: integration.identifier,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: {
        url: 'https://example.com/webhook',
      },
    } as any;

    const { error } = await expectSdkZodError(() => novuClient.channelEndpoints.create(createDto));

    expect(error).to.exist;
    expect(error?.name).to.equal('SDKValidationError');
  });

  it('should fail when connection does not exist', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const createDto: CreateSlackChannelEndpointDto = {
      integrationIdentifier: integration.identifier,
      connectionIdentifier: 'non-existent-connection',
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.SLACK_CHANNEL,
      endpoint: {
        channelId: 'C123456789',
      },
    };

    const { error } = await expectSdkExceptionGeneric(() => novuClient.channelEndpoints.create(createDto));

    expect(error).to.exist;
    expect(error?.name).to.equal('ErrorDto');
  });

  it('should create Webex room endpoint with connection', async () => {
    const integration = await createWebexIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();
    const connection = await createConnection(novuClient, integration.identifier, subscriber.subscriberId);

    const createDto: CreateWebexRoomEndpointDto = {
      integrationIdentifier: integration.identifier,
      connectionIdentifier: connection.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.WEBEX_ROOM,
      endpoint: {
        roomId: 'Y2lzY29zcGFyazovL3VzL1JPT00vMTIz',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.identifier).to.be.a('string');
    expect(result.integrationIdentifier).to.equal(integration.identifier);
    expect(result.connectionIdentifier).to.equal(connection.identifier);
    expect(result.subscriberId).to.equal(subscriber.subscriberId);
    expect(result.type).to.equal(ENDPOINT_TYPES.WEBEX_ROOM);
    expect((result.endpoint as { roomId: string }).roomId).to.equal('Y2lzY29zcGFyazovL3VzL1JPT00vMTIz');
  });

  it('should create Webex person endpoint with connection', async () => {
    const integration = await createWebexIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();
    const connection = await createConnection(novuClient, integration.identifier, subscriber.subscriberId);

    const createDto: CreateWebexPersonEndpointDto = {
      integrationIdentifier: integration.identifier,
      connectionIdentifier: connection.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.WEBEX_PERSON,
      endpoint: {
        personEmail: 'user@example.com',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.identifier).to.be.a('string');
    expect(result.integrationIdentifier).to.equal(integration.identifier);
    expect(result.connectionIdentifier).to.equal(connection.identifier);
    expect(result.subscriberId).to.equal(subscriber.subscriberId);
    expect(result.type).to.equal(ENDPOINT_TYPES.WEBEX_PERSON);
    expect((result.endpoint as { personEmail: string }).personEmail).to.equal('user@example.com');
  });

  it('should fail when Webex endpoint omits connectionIdentifier', async () => {
    const integration = await createWebexIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const createDto = {
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.WEBEX_ROOM,
      endpoint: {
        roomId: 'Y2lzY29zcGFyazovL3VzL1JPT00vMTIz',
      },
    } as any;

    const { error } = await expectSdkExceptionGeneric(() => novuClient.channelEndpoints.create(createDto));

    expect(error).to.exist;
    expect(error?.name).to.equal('ErrorDto');
    expect(error?.message).to.equal('Channel endpoint type "webex_room" requires a connectionIdentifier');
  });

  it('should fail when creating a Webex endpoint for a non-Webex integration', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();
    const connection = await createConnection(novuClient, integration.identifier, subscriber.subscriberId);

    const createDto: CreateWebexRoomEndpointDto = {
      integrationIdentifier: integration.identifier,
      connectionIdentifier: connection.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.WEBEX_ROOM,
      endpoint: {
        roomId: 'Y2lzY29zcGFyazovL3VzL1JPT00vMTIz',
      },
    };

    const { error } = await expectSdkExceptionGeneric(() => novuClient.channelEndpoints.create(createDto));

    expect(error).to.exist;
    expect(error?.name).to.equal('ErrorDto');
  });

  it('should fail when Webex endpoint context differs from the channel connection context', async () => {
    const integration = await createWebexIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();
    const connection = await createConnection(novuClient, integration.identifier, subscriber.subscriberId);

    const createDto: CreateWebexRoomEndpointDto = {
      integrationIdentifier: integration.identifier,
      connectionIdentifier: connection.identifier,
      subscriberId: subscriber.subscriberId,
      context: {
        tenant: 'acme-corp',
      },
      type: ENDPOINT_TYPES.WEBEX_ROOM,
      endpoint: {
        roomId: 'Y2lzY29zcGFyazovL3VzL1JPT00vMTIz',
      },
    };

    const { error } = await expectSdkExceptionGeneric(() => novuClient.channelEndpoints.create(createDto));

    expect(error).to.exist;
    expect(error?.name).to.equal('ErrorDto');
  });

  it('should create a telegram_chat endpoint with the supplied chatId', async () => {
    const integration = await createTelegramIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const createDto: CreateTelegramChatEndpointDto = {
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.TELEGRAM_CHAT,
      endpoint: {
        chatId: '987654321',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.identifier).to.be.a('string');
    expect(result.integrationIdentifier).to.equal(integration.identifier);
    expect(result.subscriberId).to.equal(subscriber.subscriberId);
    expect(result.type).to.equal(ENDPOINT_TYPES.TELEGRAM_CHAT);
    expect((result.endpoint as { chatId: string }).chatId).to.equal('987654321');
    expect(result.connectionIdentifier).to.be.null;
  });

  it('should create a line_user endpoint with the supplied userId', async () => {
    const integration = await createLineIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const createDto = {
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.LINE_USER,
      endpoint: {
        userId: 'U1234567890abcdef',
      },
    };

    const { result } = await novuClient.channelEndpoints.create(createDto);

    expect(result.identifier).to.be.a('string');
    expect(result.integrationIdentifier).to.equal(integration.identifier);
    expect(result.subscriberId).to.equal(subscriber.subscriberId);
    expect(result.type).to.equal(ENDPOINT_TYPES.LINE_USER);
    expect((result.endpoint as { userId: string }).userId).to.equal('U1234567890abcdef');
    expect(result.connectionIdentifier).to.be.null;
  });

  it('should create an opsgenie_integration endpoint with the secret persisted encrypted on the endpoint document', async () => {
    const integration = await createOpsgenieIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.OPSGENIE_INTEGRATION,
      endpoint: { apiKey: VALID_OPSGENIE_API_KEY, region: 'eu' },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.type).to.equal(ENDPOINT_TYPES.OPSGENIE_INTEGRATION);
    expect(res.body.data.subscriberId).to.equal(subscriber.subscriberId);
    expect(res.body.data.connectionIdentifier).to.be.null;
    // The response returns the plaintext wire shape.
    expect(res.body.data.endpoint.apiKey).to.equal(VALID_OPSGENIE_API_KEY);
    expect(res.body.data.endpoint.region).to.equal('eu');

    // Secret fields are encrypted on the endpoint document at rest.
    const storedEndpoint = await channelEndpointRepository.findOne({
      identifier: res.body.data.identifier,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });
    expect(storedEndpoint).to.exist;
    const storedApiKey = (storedEndpoint?.endpoint as { apiKey?: string })?.apiKey;
    expect(storedApiKey).to.be.a('string');
    expect(storedApiKey).to.not.equal(VALID_OPSGENIE_API_KEY);
    expect(storedApiKey?.startsWith('nvsk.')).to.be.true;
    expect((storedEndpoint?.endpoint as { region?: string })?.region).to.equal('eu');
  });

  it('should reject an opsgenie endpoint when the apiKey is not a UUID', async () => {
    const integration = await createOpsgenieIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.OPSGENIE_INTEGRATION,
      endpoint: { apiKey: 'not-a-uuid', region: 'us' },
    });

    // Command-level schema validation rejects malformed wire shapes with 422,
    // matching the pagerduty_service behavior.
    expect(res.status).to.equal(422);
  });

  it('should fail with 409 when an opsgenie endpoint already exists for the subscriber and integration', async () => {
    const integration = await createOpsgenieIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const payload = {
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.OPSGENIE_INTEGRATION,
      endpoint: { apiKey: VALID_OPSGENIE_API_KEY, region: 'us' },
    };

    const firstRes = await session.testAgent.post('/v1/channel-endpoints').send(payload);
    expect(firstRes.status).to.equal(201);

    const duplicateRes = await session.testAgent.post('/v1/channel-endpoints').send(payload);
    expect(duplicateRes.status).to.equal(409);
    expect(duplicateRes.body.message).to.include(subscriber.subscriberId);
  });

  it('should fail with 404 for opsgenie when the subscriber does not exist and createSubscriberIfMissing is not set', async () => {
    const integration = await createOpsgenieIntegration(session);

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: 'ghost-opsgenie-subscriber',
      type: ENDPOINT_TYPES.OPSGENIE_INTEGRATION,
      endpoint: { apiKey: VALID_OPSGENIE_API_KEY, region: 'us' },
    });

    expect(res.status).to.equal(404);
    expect(res.body.message).to.include('Subscriber not found: ghost-opsgenie-subscriber');
    expect(res.body.message).to.include('createSubscriberIfMissing');
  });

  it('should create the subscriber on the fly for opsgenie when createSubscriberIfMissing is true', async () => {
    const integration = await createOpsgenieIntegration(session);
    const subscriberId = `jit-opsgenie-subscriber-${Date.now()}`;

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId,
      createSubscriberIfMissing: true,
      type: ENDPOINT_TYPES.OPSGENIE_INTEGRATION,
      endpoint: { apiKey: VALID_OPSGENIE_API_KEY, region: 'us' },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.subscriberId).to.equal(subscriberId);

    const subscriberRes = await session.testAgent.get(`/v1/subscribers/${subscriberId}`);
    expect(subscriberRes.status).to.equal(200);
    expect(subscriberRes.body.data.subscriberId).to.equal(subscriberId);
  });

  it('should not modify an existing subscriber for opsgenie when createSubscriberIfMissing is true', async () => {
    const integration = await createOpsgenieIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber({ firstName: 'Original' });

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      createSubscriberIfMissing: true,
      type: ENDPOINT_TYPES.OPSGENIE_INTEGRATION,
      endpoint: { apiKey: VALID_OPSGENIE_API_KEY, region: 'us' },
    });

    expect(res.status).to.equal(201);

    const subscriberRes = await session.testAgent.get(`/v1/subscribers/${subscriber.subscriberId}`);
    expect(subscriberRes.status).to.equal(200);
    expect(subscriberRes.body.data.firstName).to.equal('Original');
  });

  it('should create a pagerduty_service endpoint for a PagerDuty integration', async () => {
    const integration = await createPagerDutyIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.PAGERDUTY_SERVICE,
      endpoint: {
        routingKey: VALID_PAGERDUTY_ROUTING_KEY,
        region: 'us',
      },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.type).to.equal(ENDPOINT_TYPES.PAGERDUTY_SERVICE);
    expect(res.body.data.subscriberId).to.equal(subscriber.subscriberId);
    expect(res.body.data.endpoint.routingKey).to.equal(VALID_PAGERDUTY_ROUTING_KEY);
    expect(res.body.data.endpoint.region).to.equal('us');
    expect(res.body.data.connectionIdentifier).to.be.null;
  });

  it('should fail when creating a pagerduty_service endpoint for a non-PagerDuty integration', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.PAGERDUTY_SERVICE,
      endpoint: {
        routingKey: VALID_PAGERDUTY_ROUTING_KEY,
        region: 'us',
      },
    });

    expect(res.status).to.equal(400);
    expect(res.body.message).to.include('requires a PagerDuty integration');
  });

  it('should create a grafana_oncall_integration endpoint with url and authToken persisted encrypted', async () => {
    const integration = await createGrafanaIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
      endpoint: { url: VALID_GRAFANA_WEBHOOK_URL, authToken: 'glsa_secret123' },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.type).to.equal(ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION);
    expect(res.body.data.subscriberId).to.equal(subscriber.subscriberId);
    expect(res.body.data.connectionIdentifier).to.be.null;
    // The response returns the plaintext wire shape.
    expect(res.body.data.endpoint.url).to.equal(VALID_GRAFANA_WEBHOOK_URL);
    expect(res.body.data.endpoint.authToken).to.equal('glsa_secret123');

    // Secret fields are encrypted on the endpoint document at rest.
    const storedEndpoint = await channelEndpointRepository.findOne({
      identifier: res.body.data.identifier,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });
    expect(storedEndpoint).to.exist;
    const storedUrl = (storedEndpoint?.endpoint as { url?: string })?.url;
    expect(storedUrl).to.be.a('string');
    expect(storedUrl).to.not.equal(VALID_GRAFANA_WEBHOOK_URL);
    expect(storedUrl?.startsWith('nvsk.')).to.be.true;
    const storedAuthToken = (storedEndpoint?.endpoint as { authToken?: string })?.authToken;
    expect(storedAuthToken?.startsWith('nvsk.')).to.be.true;
  });

  it('should create a grafana_oncall_integration endpoint without an authToken', async () => {
    const integration = await createGrafanaIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
      endpoint: { url: VALID_GRAFANA_WEBHOOK_URL },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.endpoint.url).to.equal(VALID_GRAFANA_WEBHOOK_URL);
    expect(res.body.data.endpoint.authToken).to.be.undefined;
  });

  it('should reject a grafana endpoint when the url is not a formatted-webhook url', async () => {
    const integration = await createGrafanaIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
      endpoint: { url: 'https://acme.grafana.net/some/other/path' },
    });

    // Command-level schema validation rejects malformed wire shapes with 422,
    // matching the pagerduty_service/opsgenie_integration behavior.
    expect(res.status).to.equal(422);
  });

  it('should fail with 409 when a grafana endpoint already exists for the subscriber and integration', async () => {
    const integration = await createGrafanaIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const payload = {
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
      endpoint: { url: VALID_GRAFANA_WEBHOOK_URL },
    };

    const firstRes = await session.testAgent.post('/v1/channel-endpoints').send(payload);
    expect(firstRes.status).to.equal(201);

    const duplicateRes = await session.testAgent.post('/v1/channel-endpoints').send(payload);
    expect(duplicateRes.status).to.equal(409);
    expect(duplicateRes.body.message).to.include(subscriber.subscriberId);
  });

  it('should fail when creating a grafana endpoint for a non-Grafana integration', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
      endpoint: { url: VALID_GRAFANA_WEBHOOK_URL },
    });

    expect(res.status).to.equal(400);
    expect(res.body.message).to.include('requires a Grafana integration');
  });

  it('should fail with 404 for grafana when the subscriber does not exist and createSubscriberIfMissing is not set', async () => {
    const integration = await createGrafanaIntegration(session);

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: 'ghost-grafana-subscriber',
      type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
      endpoint: { url: VALID_GRAFANA_WEBHOOK_URL },
    });

    expect(res.status).to.equal(404);
    expect(res.body.message).to.include('Subscriber not found: ghost-grafana-subscriber');
    expect(res.body.message).to.include('createSubscriberIfMissing');
  });

  it('should create the subscriber on the fly for grafana when createSubscriberIfMissing is true', async () => {
    const integration = await createGrafanaIntegration(session);
    const subscriberId = `jit-grafana-subscriber-${Date.now()}`;

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId,
      createSubscriberIfMissing: true,
      type: ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION,
      endpoint: { url: VALID_GRAFANA_WEBHOOK_URL },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.subscriberId).to.equal(subscriberId);

    const subscriberRes = await session.testAgent.get(`/v1/subscribers/${subscriberId}`);
    expect(subscriberRes.status).to.equal(200);
    expect(subscriberRes.body.data.subscriberId).to.equal(subscriberId);
  });

  it('should create a tool_webhook endpoint with the secret persisted encrypted on the endpoint document', async () => {
    const integration = await createToolWebhookIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint: { url: VALID_TOOL_WEBHOOK_URL, headers: { Authorization: 'Bearer test-token' }, method: 'POST' },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.type).to.equal(ENDPOINT_TYPES.TOOL_WEBHOOK);
    expect(res.body.data.subscriberId).to.equal(subscriber.subscriberId);
    expect(res.body.data.connectionIdentifier).to.be.null;
    // The response returns the plaintext wire shape.
    expect(res.body.data.endpoint.url).to.equal(VALID_TOOL_WEBHOOK_URL);
    expect(res.body.data.endpoint.headers).to.deep.equal({ Authorization: 'Bearer test-token' });
    expect(res.body.data.endpoint.method).to.equal('POST');

    // Secret fields are encrypted on the endpoint document at rest; method stays plaintext.
    const storedEndpoint = await channelEndpointRepository.findOne({
      identifier: res.body.data.identifier,
      _organizationId: session.organization._id,
      _environmentId: session.environment._id,
    });
    expect(storedEndpoint).to.exist;
    const storedUrl = (storedEndpoint?.endpoint as { url?: string })?.url;
    expect(storedUrl).to.be.a('string');
    expect(storedUrl).to.not.equal(VALID_TOOL_WEBHOOK_URL);
    expect(storedUrl?.startsWith('nvsk.')).to.be.true;
    const storedHeaders = (storedEndpoint?.endpoint as { headers?: Record<string, string> })?.headers;
    expect(storedHeaders?.Authorization?.startsWith('nvsk.')).to.be.true;
    expect((storedEndpoint?.endpoint as { method?: string })?.method).to.equal('POST');
  });

  it('should reject a tool_webhook endpoint whose Host header is not the host of its url', async () => {
    const integration = await createToolWebhookIntegration(session);
    const subscriber = await createSubscribersService(session).createSubscriber();
    const createWithHost = (host: string) =>
      session.testAgent.post('/v1/channel-endpoints').send({
        integrationIdentifier: integration.identifier,
        subscriberId: subscriber.subscriberId,
        type: ENDPOINT_TYPES.TOOL_WEBHOOK,
        endpoint: { url: VALID_TOOL_WEBHOOK_URL, headers: { Host: host } },
      });

    const rejected = await createWithHost('other-site.example');
    expect(rejected.status).to.equal(400);
    expect(rejected.body.message).to.equal('The Host header must match the url.');

    const accepted = await createWithHost(new URL(VALID_TOOL_WEBHOOK_URL).host);
    expect(accepted.status).to.equal(201);
  });

  it('should allow creating multiple tool_webhook endpoints for the same subscriber and integration', async () => {
    const integration = await createToolWebhookIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const firstRes = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint: { url: 'https://example.com/tools/first' },
    });
    expect(firstRes.status).to.equal(201);

    const secondRes = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint: { url: 'https://example.com/tools/second' },
    });
    // Unlike PagerDuty/Opsgenie, tool_webhook has no unique-per-subscriber-integration
    // index, so a second endpoint for the same subscriber/integration succeeds.
    expect(secondRes.status).to.equal(201);
    expect(secondRes.body.data.identifier).to.not.equal(firstRes.body.data.identifier);
    expect(secondRes.body.data.connectionIdentifier).to.be.null;
  });

  it('should reject a tool_webhook endpoint with a malformed url', async () => {
    const integration = await createToolWebhookIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint: { url: 'not-a-valid-url' },
    });

    // Command-level schema validation rejects malformed wire shapes with 422,
    // matching the pagerduty_service/opsgenie_integration behavior.
    expect(res.status).to.equal(422);
  });

  it('should fail when creating a tool_webhook endpoint for a non-Tool-webhook integration', async () => {
    const integration = await createSlackIntegration(session);
    const subscribersService = createSubscribersService(session);
    const subscriber = await subscribersService.createSubscriber();

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: subscriber.subscriberId,
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint: { url: VALID_TOOL_WEBHOOK_URL },
    });

    expect(res.status).to.equal(400);
    expect(res.body.message).to.include('requires a Tool webhook integration');
  });

  it('should fail with 404 for tool_webhook when the subscriber does not exist and createSubscriberIfMissing is not set', async () => {
    const integration = await createToolWebhookIntegration(session);

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId: 'ghost-tool-webhook-subscriber',
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint: { url: VALID_TOOL_WEBHOOK_URL },
    });

    expect(res.status).to.equal(404);
    expect(res.body.message).to.include('Subscriber not found: ghost-tool-webhook-subscriber');
    expect(res.body.message).to.include('createSubscriberIfMissing');
  });

  it('should create the subscriber on the fly for tool_webhook when createSubscriberIfMissing is true', async () => {
    const integration = await createToolWebhookIntegration(session);
    const subscriberId = `jit-tool-webhook-subscriber-${Date.now()}`;

    const res = await session.testAgent.post('/v1/channel-endpoints').send({
      integrationIdentifier: integration.identifier,
      subscriberId,
      createSubscriberIfMissing: true,
      type: ENDPOINT_TYPES.TOOL_WEBHOOK,
      endpoint: { url: VALID_TOOL_WEBHOOK_URL },
    });

    expect(res.status).to.equal(201);
    expect(res.body.data.subscriberId).to.equal(subscriberId);

    const subscriberRes = await session.testAgent.get(`/v1/subscribers/${subscriberId}`);
    expect(subscriberRes.status).to.equal(200);
    expect(subscriberRes.body.data.subscriberId).to.equal(subscriberId);
  });
});
