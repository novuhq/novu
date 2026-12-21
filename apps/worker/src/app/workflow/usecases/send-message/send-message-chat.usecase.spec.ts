import { ChatFactory, DetailEnum } from '@novu/application-generic';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  ENDPOINT_TYPES,
  ExecutionDetailsStatusEnum,
  INTEGRATION_OVERRIDES_OUTPUT_KEY,
  TriggerOverrides,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { hasChatContentOverride, SendMessageChat } from './send-message-chat.usecase';
import { SendMessageStatus } from './send-message-type.usecase';

describe('SendMessageChat - phone-based channel de-duplication', () => {
  function buildUsecase(
    overrides: {
      channelEndpointGroups?: Array<{
        integrationIdentifier: string;
        providerId: string;
        channelData: unknown[];
      }>;
      activePhoneProviders?: ChatProviderIdEnum[];
    } = {}
  ) {
    const {
      channelEndpointGroups = [],
      activePhoneProviders = [ChatProviderIdEnum.WhatsAppBusiness, ChatProviderIdEnum.Sendblue],
    } = overrides;

    const resolveChannelEndpoints = {
      execute: sinon.stub().resolves(channelEndpointGroups),
    };
    const selectIntegration = {
      execute: sinon.stub().callsFake(async (command: { providerId: ChatProviderIdEnum }) => {
        return activePhoneProviders.includes(command.providerId)
          ? { integration: { providerId: command.providerId } }
          : null;
      }),
    };

    const usecase = new SendMessageChat(
      {} as never, // subscriberRepository
      {} as never, // messageRepository
      {} as never, // compileTemplate
      selectIntegration as never,
      {} as never, // getNovuProviderCredentials
      {} as never, // selectVariant
      { execute: sinon.stub().resolves(undefined) } as never, // createExecutionDetails
      {} as never, // moduleRef
      {} as never, // sendWebhookMessage
      resolveChannelEndpoints as never,
      {} as never, // agentRepository
      {} as never, // agentIntegrationRepository
      { getFlag: sinon.stub().resolves(true) } as never, // featureFlagsService
      {} as never // msTeamsTokenService
    );

    return { usecase, resolveChannelEndpoints, selectIntegration };
  }

  function buildCommand(subscriberOverrides: Record<string, unknown> = {}) {
    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload: {},
      overrides: {},
      transactionId: 'txn_1',
      notificationId: 'notif_1',
      _templateId: 'tpl_1',
      subscriberId: 'sub_1',
      _subscriberId: '_sub_1',
      jobId: 'job_1',
      tags: [],
      contextKeys: [],
      compileContext: {
        subscriber: {
          subscriberId: 'sub_1',
          locale: 'en',
          phone: '+15551234567',
          channels: [],
          ...subscriberOverrides,
        },
      } as never,
      bridgeData: { outputs: { body: 'hello' } } as never,
      step: {
        stepId: 'step_1',
        template: {
          _id: 'mt_1',
          type: ChannelTypeEnum.CHAT,
          content: 'hello',
        },
      } as never,
      job: {
        _id: 'job_1',
        tenant: undefined,
        step: {},
      } as never,
    });
  }

  it('should not auto-resolve a phone-based legacy channel when a new channel endpoint already exists for that provider', async () => {
    // Regression: subscriber has phone + a WhatsApp channel endpoint. Auto-resolving
    // WhatsApp from subscriber.phone would double-send to the same provider.
    const whatsappEndpointGroup = {
      integrationIdentifier: 'whatsapp-main',
      providerId: ChatProviderIdEnum.WhatsAppBusiness,
      channelData: [
        {
          identifier: 'ep_1',
          type: ENDPOINT_TYPES.PHONE,
          endpoint: { phoneNumber: '+15551234567' },
        },
      ],
    };

    const { usecase } = buildUsecase({
      channelEndpointGroups: [whatsappEndpointGroup],
      activePhoneProviders: [ChatProviderIdEnum.WhatsAppBusiness],
    });

    const channels = await (usecase as any).resolveAllChannels(buildCommand());

    const whatsappChannels = channels.filter(
      (channel: { data: { providerId: string } }) => channel.data.providerId === ChatProviderIdEnum.WhatsAppBusiness
    );

    expect(whatsappChannels).to.have.length(1);
    expect(whatsappChannels[0].type).to.equal('new');
  });

  it('should still auto-resolve a phone-based legacy channel when no channel endpoint exists for that provider', async () => {
    const { usecase } = buildUsecase({
      channelEndpointGroups: [],
      activePhoneProviders: [ChatProviderIdEnum.WhatsAppBusiness],
    });

    const channels = await (usecase as any).resolveAllChannels(buildCommand());

    expect(channels).to.have.length(1);
    expect(channels[0].type).to.equal('legacy');
    expect(channels[0].data.providerId).to.equal(ChatProviderIdEnum.WhatsAppBusiness);
    expect(channels[0].data.credentials.phoneNumber).to.equal('+15551234567');
  });
});

describe('SendMessageChat - Slack provider content overrides', () => {
  const slackIntegration = {
    _id: 'integration_1',
    identifier: 'slack-main',
    providerId: ChatProviderIdEnum.Slack,
    channel: ChannelTypeEnum.CHAT,
    credentials: {},
  };

  const slackChannelData = {
    identifier: 'slack-endpoint',
    type: ENDPOINT_TYPES.SLACK_CHANNEL,
    endpoint: { channelId: 'C123' },
    token: 'xoxb-token',
  };

  const persistedBlocks = [
    { type: 'section', text: { type: 'mrkdwn', text: 'persisted section' } },
    { type: 'divider' },
    { type: 'context', elements: [{ type: 'mrkdwn', text: 'persisted context' }] },
  ];

  let originalNodeEnv: typeof process.env.NODE_ENV;

  /**
   * `BaseChatHandler.send` no-ops under `NODE_ENV=test` so suites never reach a provider API. These
   * cases assert on the exact `chat.postMessage` body, so the handler has to run for real against a
   * stubbed transport.
   */
  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    sinon.restore();
  });

  function stubSlackTransport() {
    const handler = new ChatFactory().getHandler(slackIntegration as never);
    if (!handler) {
      throw new Error('Slack handler is unavailable');
    }
    const provider = handler.getProvider();
    // Fail here rather than silently letting the suite make a real request to slack.com.
    if (!('axiosInstance' in provider)) {
      throw new Error('SlackProvider no longer exposes axiosInstance');
    }

    const post = sinon.stub().resolves({ data: { ok: true }, headers: { 'x-slack-req-id': 'req_1' } });
    provider.axiosInstance = { post };
    sinon.stub(ChatFactory.prototype, 'getHandler').returns(handler);

    return post;
  }

  const slackEndpointGroup = {
    integrationIdentifier: 'slack-main',
    providerId: ChatProviderIdEnum.Slack,
    channelData: [slackChannelData],
  };

  function buildUsecase(
    endpointGroups = [slackEndpointGroup],
    createExecutionDetails = { execute: sinon.stub().resolves(undefined) }
  ) {
    const usecase = new SendMessageChat(
      {} as never, // subscriberRepository
      { create: sinon.stub().resolves({ _id: 'message_1' }) } as never,
      {} as never, // compileTemplate
      { execute: sinon.stub().resolves({ integration: slackIntegration }) } as never,
      {} as never, // getNovuProviderCredentials
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      createExecutionDetails as never,
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      { execute: sinon.stub().resolves(endpointGroups) } as never,
      {} as never, // agentRepository
      {} as never, // agentIntegrationRepository
      { getFlag: sinon.stub().resolves(true) } as never, // featureFlagsService: IS_CHAT_BLOCK_EDITOR_ENABLED
      {} as never // msTeamsTokenService
    );

    return usecase;
  }

  interface TestTriggerOverrides extends TriggerOverrides {
    steps?: Record<string, { providers?: Record<string, Record<string, unknown>> }>;
  }

  function buildCommand(
    options: {
      providerOverrides?: Record<string, unknown>;
      overrides?: TestTriggerOverrides;
      card?: Record<string, unknown>;
      subscriberChannels?: Array<Record<string, unknown>>;
    } = {}
  ) {
    const { providerOverrides, overrides = {}, card, subscriberChannels = [] } = options;

    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload: {},
      overrides: overrides as never,
      transactionId: 'txn_1',
      notificationId: 'notif_1',
      _templateId: 'tpl_1',
      subscriberId: 'sub_1',
      _subscriberId: '_sub_1',
      jobId: 'job_1',
      tags: [],
      contextKeys: [],
      compileContext: {
        subscriber: { subscriberId: 'sub_1', locale: 'en', channels: subscriberChannels },
      } as never,
      bridgeData: {
        outputs: {
          body: 'compiled step body',
          ...(card ? { card } : {}),
        },
        ...(providerOverrides && { providers: { [ChatProviderIdEnum.Slack]: providerOverrides } }),
      } as never,
      step: {
        stepId: 'step_1',
        template: {
          _id: 'mt_1',
          type: ChannelTypeEnum.CHAT,
          content: 'compiled step body',
        },
      } as never,
      job: {
        _id: 'job_1',
        _environmentId: 'env_1',
        _organizationId: 'org_1',
        _subscriberId: '_sub_1',
        subscriberId: 'sub_1',
        _notificationId: 'notif_1',
        _templateId: 'tpl_1',
        transactionId: 'txn_1',
        identifier: 'wf-identifier',
        type: ChannelTypeEnum.CHAT,
        step: { stepId: 'step_1' },
      } as never,
    });
  }

  it('delivers persisted Slack provider overrides to chat.postMessage with their blocks intact', async () => {
    const post = stubSlackTransport();

    const result = await buildUsecase().execute(buildCommand({ providerOverrides: { blocks: persistedBlocks } }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(post);

    const [url, body] = post.firstCall.args;
    expect(url).to.equal('https://slack.com/api/chat.postMessage');
    expect(body.channel).to.equal('C123');
    expect(body.blocks).to.deep.equal(persistedBlocks);
  });

  it('records Slack on the sent trace when the job snapshot is another chat provider', async () => {
    stubSlackTransport();
    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };
    const command = buildCommand();
    command.job.providerId = ChatProviderIdEnum.MsTeams;

    const result = await buildUsecase([slackEndpointGroup], createExecutionDetails).execute(command);

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const sentTrace = createExecutionDetails.execute
      .getCalls()
      .map((call) => call.args[0])
      .find((detail) => detail.detail === DetailEnum.MESSAGE_SENT);

    expect(sentTrace?.providerId).to.equal(ChatProviderIdEnum.Slack);
  });

  it('lets a step-scoped trigger override replace the persisted blocks instead of merging them by index', async () => {
    const post = stubSlackTransport();
    const triggerBlocks = [{ type: 'header', text: { type: 'plain_text', text: 'trigger header' } }];

    const result = await buildUsecase().execute(
      buildCommand({
        providerOverrides: { blocks: persistedBlocks },
        overrides: {
          steps: { step_1: { providers: { [ChatProviderIdEnum.Slack]: { blocks: triggerBlocks } } } },
        },
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(post.firstCall.args[1].blocks).to.deep.equal(triggerBlocks);
  });

  it('layers the selected integration override over the Slack provider override without forwarding the others', async () => {
    const post = stubSlackTransport();

    const result = await buildUsecase().execute(
      buildCommand({
        providerOverrides: {
          text: 'provider text',
          blocks: persistedBlocks,
          [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
            'slack-main': { text: 'slack-main text' },
            'slack-other': { text: 'slack-other text' },
          },
        },
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    const body = post.firstCall.args[1];
    expect(body.text).to.equal('slack-main text');
    expect(body.blocks).to.deep.equal(persistedBlocks);
    expect(JSON.stringify(body)).to.not.include('slack-other');
  });

  it('applies the integration override to legacy subscriber channels, including the webhook URL', async () => {
    const send = sinon.stub().resolves({});
    sinon.stub(ChatFactory.prototype, 'getHandler').returns({ send } as never);
    const integrationWebhookUrl = 'https://hooks.slack.com/services/T0/B0/slack-main';

    const result = await buildUsecase([]).execute(
      buildCommand({
        providerOverrides: {
          text: 'provider text',
          [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
            'slack-main': { webhookUrl: integrationWebhookUrl },
            'slack-other': { webhookUrl: 'https://hooks.slack.com/services/T0/B0/slack-other' },
          },
        },
        subscriberChannels: [
          {
            providerId: ChatProviderIdEnum.Slack,
            _integrationId: '64a1b2c3d4e5f60718293a4b',
            credentials: { webhookUrl: 'https://hooks.slack.com/services/T0/B0/subscriber' },
          },
        ],
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(send);
    const sendArgs = send.firstCall.args[0];
    expect(sendArgs.channelData.endpoint.url).to.equal(integrationWebhookUrl);
    expect(sendArgs.bridgeProviderData).to.deep.equal({ text: 'provider text', webhookUrl: integrationWebhookUrl });
  });

  it('falls back to the compiled step body as the Slack notification text when the override omits it', async () => {
    const post = stubSlackTransport();

    const result = await buildUsecase().execute(buildCommand({ providerOverrides: { blocks: persistedBlocks } }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(post.firstCall.args[1].text).to.equal('compiled step body');
  });

  function stubSlackHandlerWithCardResolve(nativePayload: Record<string, unknown>) {
    const handler = new ChatFactory().getHandler(slackIntegration as never);
    if (!handler) {
      throw new Error('Slack handler is unavailable');
    }
    const provider = handler.getProvider();
    if (!('axiosInstance' in provider)) {
      throw new Error('SlackProvider no longer exposes axiosInstance');
    }

    const post = sinon.stub().resolves({ data: { ok: true }, headers: { 'x-slack-req-id': 'req_1' } });
    provider.axiosInstance = { post };

    const resolveCardContent = sinon.stub(handler as never, 'resolveCardContent').resolves({
      content: 'card fallback text',
      nativePayload,
      validation: [],
    });
    sinon.stub(ChatFactory.prototype, 'getHandler').returns(handler);

    return { post, resolveCardContent };
  }

  const demoCard = {
    type: 'card',
    children: [{ type: 'text', content: 'default card body', style: 'plain' }],
  };

  it('does not send default card Block Kit when a Slack text content override is set (NV-8548)', async () => {
    const cardBlocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'default card block' } }];
    const { post, resolveCardContent } = stubSlackHandlerWithCardResolve({ blocks: cardBlocks });

    const result = await buildUsecase().execute(
      buildCommand({
        providerOverrides: { text: 'override text from providerOverrides' },
        card: demoCard,
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.notCalled(resolveCardContent);
    sinon.assert.calledOnce(post);

    const body = post.firstCall.args[1];
    expect(body.text).to.equal('override text from providerOverrides');
    expect(body.blocks).to.equal(undefined);
  });

  it('still resolves the compiled card into Block Kit when there is no content override', async () => {
    const cardBlocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'default card block' } }];
    const { post, resolveCardContent } = stubSlackHandlerWithCardResolve({ blocks: cardBlocks });

    const result = await buildUsecase().execute(buildCommand({ card: demoCard }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(resolveCardContent);
    expect(post.firstCall.args[1].text).to.equal('card fallback text');
    expect(post.firstCall.args[1].blocks).to.deep.equal(cardBlocks);
  });

  it('still resolves the compiled card when overrides are routing/metadata-only', async () => {
    const cardBlocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'default card block' } }];
    const { post, resolveCardContent } = stubSlackHandlerWithCardResolve({ blocks: cardBlocks });

    const result = await buildUsecase().execute(
      buildCommand({
        providerOverrides: {
          webhookUrl: 'https://hooks.example/override',
          'slack-endpoint': { endpoint: { channelId: 'C_OVERRIDE' } },
        },
        card: demoCard,
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(resolveCardContent);
    expect(post.firstCall.args[1].blocks).to.deep.equal(cardBlocks);
  });
});

describe('hasChatContentOverride', () => {
  it('treats primary content and native rich payloads as content overrides', () => {
    expect(hasChatContentOverride(ChatProviderIdEnum.Slack, { text: 'hi' })).to.equal(true);
    expect(hasChatContentOverride(ChatProviderIdEnum.Slack, { blocks: [] })).to.equal(true);
    expect(hasChatContentOverride(ChatProviderIdEnum.MsTeams, { attachments: [] })).to.equal(true);
  });

  it('ignores routing and metadata-only keys', () => {
    expect(hasChatContentOverride(ChatProviderIdEnum.Slack, { webhookUrl: 'https://example.com' })).to.equal(false);
    expect(
      hasChatContentOverride(ChatProviderIdEnum.Slack, {
        'slack-endpoint': { endpoint: { channelId: 'C123' } },
      })
    ).to.equal(false);
  });
});

describe('SendMessageChat - agent assigned path', () => {
  const slackUserData = {
    type: ENDPOINT_TYPES.SLACK_USER,
    identifier: 'ep_user_1',
    token: 'xoxb-test',
    endpoint: { userId: 'U123' },
  };

  const slackIntegration = {
    _id: 'integration_1',
    identifier: 'slack-main',
    providerId: ChatProviderIdEnum.Slack,
    channel: ChannelTypeEnum.CHAT,
    credentials: {},
  };

  afterEach(() => {
    sinon.restore();
  });

  function buildAgentUsecase(
    options: {
      channelData?: unknown[];
      linked?: boolean;
      linkedRefs?: Array<{ identifier: string; providerId: string }>;
      integration?: {
        _id: string;
        identifier: string;
        providerId: ChatProviderIdEnum;
        channel: ChannelTypeEnum;
        credentials: Record<string, unknown>;
      };
      chatHandlerSend?: sinon.SinonStub;
      updateMessage?: sinon.SinonStub;
      jobAgentId?: string | null;
      workflowAgentIdentifier?: string;
    } = {}
  ) {
    const {
      channelData = [slackUserData],
      linked = true,
      integration = slackIntegration,
      chatHandlerSend = sinon.stub().resolves({
        id: 'D123:1777837477.371619',
        date: new Date().toISOString(),
      }),
      updateMessage = sinon.stub().resolves(undefined),
      jobAgentId,
      workflowAgentIdentifier,
    } = options;
    const linkedRefs =
      options.linkedRefs ??
      (linked ? [{ identifier: integration.identifier, providerId: integration.providerId }] : []);

    sinon.stub(ChatFactory.prototype, 'getHandler').returns({
      send: chatHandlerSend,
      resolveCardContent: sinon.stub().resolves({ content: 'agent hello', nativePayload: {}, validation: [] }),
    } as never);

    const agentRepository = {
      findOne: sinon.stub().resolves(workflowAgentIdentifier ? { _id: 'agent_from_workflow' } : null),
    };
    const agentIntegrationRepository = {
      listLinkedIntegrationRefs: sinon.stub().resolves(linkedRefs),
    };
    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };
    const sendWebhookMessage = { execute: sinon.stub().resolves(undefined) };
    const messageRepository = {
      create: sinon.stub().resolves({ _id: 'message_1' }),
      updateMessageStatus: sinon.stub().resolves(undefined),
      update: updateMessage,
    };
    const selectIntegration = {
      execute: sinon.stub().resolves({ integration }),
    };
    const featureFlagsService = {
      getFlag: sinon.stub().resolves(false),
    };

    const usecase = new SendMessageChat(
      {} as never,
      messageRepository as never,
      {} as never,
      selectIntegration as never,
      {} as never,
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      createExecutionDetails as never,
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      sendWebhookMessage as never,
      {
        execute: sinon.stub().resolves([
          {
            integrationIdentifier: integration.identifier,
            providerId: integration.providerId,
            channelData,
          },
        ]),
      } as never,
      agentRepository as never,
      agentIntegrationRepository as never,
      featureFlagsService as never,
      {} as never // msTeamsTokenService
    );

    return {
      usecase,
      chatHandlerSend,
      updateMessage,
      createExecutionDetails,
      sendWebhookMessage,
      messageRepository,
      agentIntegrationRepository,
      jobAgentId,
      workflowAgentIdentifier,
    };
  }

  function buildAgentCommand(options: { jobAgentId?: string | null; workflowAgentIdentifier?: string } = {}) {
    const { jobAgentId, workflowAgentIdentifier } = options;

    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload: {},
      overrides: {},
      transactionId: 'txn_1',
      notificationId: 'notif_1',
      _templateId: 'tpl_1',
      subscriberId: 'sub_1',
      _subscriberId: '_sub_1',
      jobId: 'job_1',
      tags: [],
      contextKeys: [],
      compileContext: {
        subscriber: { subscriberId: 'sub_1', locale: 'en', channels: [] },
      } as never,
      bridgeData: { outputs: { body: 'agent hello' } } as never,
      step: {
        stepId: 'step_1',
        template: {
          _id: 'mt_1',
          type: ChannelTypeEnum.CHAT,
          content: 'agent hello',
        },
      } as never,
      workflow: workflowAgentIdentifier ? ({ agent: { identifier: workflowAgentIdentifier } } as never) : undefined,
      job: {
        _id: 'job_1',
        _environmentId: 'env_1',
        _organizationId: 'org_1',
        _subscriberId: '_sub_1',
        subscriberId: 'sub_1',
        _notificationId: 'notif_1',
        _templateId: 'tpl_1',
        transactionId: 'txn_1',
        identifier: 'wf-identifier',
        type: ChannelTypeEnum.CHAT,
        step: { stepId: 'step_1' },
        ...(jobAgentId !== undefined ? { _agentId: jobAgentId } : {}),
      } as never,
    });
  }

  it('routes agent-assigned Slack delivery through ChatFactory and stamps provider identifier on message', async () => {
    const { usecase, chatHandlerSend, updateMessage } = buildAgentUsecase({ jobAgentId: 'agent_1' });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledOnce(updateMessage);
    expect(updateMessage.firstCall.args[0]).to.deep.equal({
      _id: 'message_1',
      _environmentId: 'env_1',
    });
    expect(updateMessage.firstCall.args[1]).to.deep.equal({
      $set: {
        identifier: 'D123:1777837477.371619',
        _agentId: 'agent_1',
      },
    });
  });

  it('does not stamp provider identifier when provider send fails', async () => {
    const chatHandlerSend = sinon.stub().rejects(new Error('slack down'));
    const updateMessage = sinon.stub().resolves(undefined);
    const { usecase } = buildAgentUsecase({
      jobAgentId: 'agent_1',
      chatHandlerSend,
      updateMessage,
    });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(result.status).to.equal(SendMessageStatus.FAILED);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.notCalled(updateMessage);
  });

  it('stamps the composite provider id for Slack channel endpoints', async () => {
    const chatHandlerSend = sinon.stub().resolves({ id: 'C999:1234567890.123456', date: new Date().toISOString() });
    const { usecase, updateMessage } = buildAgentUsecase({
      jobAgentId: 'agent_1',
      chatHandlerSend,
      channelData: [
        {
          type: ENDPOINT_TYPES.SLACK_CHANNEL,
          identifier: 'ep_channel_1',
          token: 'xoxb-test',
          endpoint: { channelId: 'C999' },
        },
      ],
    });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(updateMessage);
    expect(updateMessage.firstCall.args[1]).to.deep.equal({
      $set: {
        identifier: 'C999:1234567890.123456',
        _agentId: 'agent_1',
      },
    });
  });

  it('keeps send success when provider identifier stamp fails (fail-soft)', async () => {
    const updateMessage = sinon.stub().rejects(new Error('mongo unavailable'));
    const { usecase, createExecutionDetails } = buildAgentUsecase({
      jobAgentId: 'agent_1',
      updateMessage,
    });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(updateMessage);
    const warningCall = createExecutionDetails.execute
      .getCalls()
      .find((call) => call.args[0]?.detail === DetailEnum.CHAT_AGENT_PLATFORM_THREAD_PERSIST_FAILED);
    expect(warningCall).to.exist;
    expect(warningCall?.args[0]?.status).to.equal(ExecutionDetailsStatusEnum.WARNING);
  });

  it('stamps identifier without agentId when job._agentId is explicitly null (opt out)', async () => {
    const { usecase, chatHandlerSend, updateMessage } = buildAgentUsecase({ jobAgentId: null });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: null }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledOnce(updateMessage);
    expect(updateMessage.firstCall.args[0]).to.deep.equal({
      _id: 'message_1',
      _environmentId: 'env_1',
    });
    expect(updateMessage.firstCall.args[1]).to.deep.equal({
      $set: { identifier: 'D123:1777837477.371619' },
    });
  });

  it('falls back to resolved channels when the integration is not linked to the assigned agent', async () => {
    const { usecase, chatHandlerSend, updateMessage, createExecutionDetails } = buildAgentUsecase({
      jobAgentId: 'agent_1',
      linked: false,
    });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledOnce(updateMessage);
    sinon.assert.calledWithMatch(createExecutionDetails.execute, {
      detail: DetailEnum.CHAT_AGENT_CHANNELS_FALLBACK,
      status: ExecutionDetailsStatusEnum.WARNING,
      raw: JSON.stringify({
        message:
          "No chat channels linked to the assigned agent were available; sent using the subscriber's configured channels",
      }),
    });
  });

  it('falls back to resolved channels for agent-assigned non-Slack endpoints', async () => {
    const { usecase, chatHandlerSend, updateMessage, createExecutionDetails } = buildAgentUsecase({
      jobAgentId: 'agent_1',
      channelData: [
        {
          type: ENDPOINT_TYPES.PHONE,
          identifier: 'ep_phone',
          endpoint: { phoneNumber: '+15551234567' },
        },
      ],
    });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledOnce(updateMessage);
    sinon.assert.calledWithMatch(createExecutionDetails.execute, {
      detail: DetailEnum.CHAT_AGENT_CHANNELS_FALLBACK,
      status: ExecutionDetailsStatusEnum.WARNING,
      raw: JSON.stringify({
        message:
          "No chat channels linked to the assigned agent were available; sent using the subscriber's configured channels",
      }),
    });
  });

  it('routes agent-assigned MS Teams user endpoints without the chat-channels fallback', async () => {
    const teamsActivityId = 'activity-abc123';
    const chatHandlerSend = sinon.stub().resolves({ id: teamsActivityId, date: new Date().toISOString() });
    const { usecase, updateMessage, createExecutionDetails } = buildAgentUsecase({
      jobAgentId: 'agent_1',
      chatHandlerSend,
      integration: {
        _id: 'integration_teams',
        identifier: 'msteams-main',
        providerId: ChatProviderIdEnum.MsTeams,
        channel: ChannelTypeEnum.CHAT,
        credentials: {},
      },
      channelData: [
        {
          type: ENDPOINT_TYPES.MS_TEAMS_USER,
          identifier: 'ep_teams_user',
          token: 'bot-framework-token',
          endpoint: { userId: '29:user1' },
          subscriberTenantId: 'tenant-1',
          clientId: 'client-1',
        },
      ],
    });

    const result = await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledOnce(updateMessage);
    expect(updateMessage.firstCall.args[1]).to.deep.equal({
      $set: {
        identifier: teamsActivityId,
        _agentId: 'agent_1',
      },
    });
    const fallbackWarning = createExecutionDetails.execute
      .getCalls()
      .find((call) => call.args[0]?.detail === DetailEnum.CHAT_AGENT_CHANNELS_FALLBACK);
    expect(fallbackWarning).to.equal(undefined);
  });

  it('resolves workflow.agent when job._agentId is unset and stamps with that agent', async () => {
    const { usecase, chatHandlerSend, updateMessage } = buildAgentUsecase({
      workflowAgentIdentifier: 'support-agent',
    });

    const result = await usecase.execute(buildAgentCommand({ workflowAgentIdentifier: 'support-agent' }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledOnce(updateMessage);
    expect(updateMessage.firstCall.args[1].$set._agentId).to.equal('agent_from_workflow');
  });

  it('stamps _agentId on legacy WhatsApp phone sends when an agent is assigned', async () => {
    const chatHandlerSend = sinon.stub().resolves({
      id: 'wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI4QkY5',
      date: new Date().toISOString(),
    });
    const updateMessage = sinon.stub().resolves(undefined);
    const whatsappIntegration = {
      _id: 'integration_wa',
      identifier: 'whatsapp-main',
      providerId: ChatProviderIdEnum.WhatsAppBusiness,
      channel: ChannelTypeEnum.CHAT,
      credentials: { apiToken: 'token', phoneNumberIdentification: '123' },
    };

    sinon.stub(ChatFactory.prototype, 'getHandler').returns({
      send: chatHandlerSend,
      resolveCardContent: sinon.stub().resolves({ content: 'agent hello', nativePayload: {}, validation: [] }),
    } as never);

    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };
    const messageRepository = {
      create: sinon.stub().resolves({ _id: 'message_1' }),
      updateMessageStatus: sinon.stub().resolves(undefined),
      update: updateMessage,
    };
    const selectIntegration = {
      execute: sinon.stub().callsFake(async (command: { providerId?: string }) => {
        if (command.providerId === ChatProviderIdEnum.WhatsAppBusiness) {
          return { integration: whatsappIntegration };
        }

        return null;
      }),
    };

    const usecase = new SendMessageChat(
      {} as never,
      messageRepository as never,
      {} as never,
      selectIntegration as never,
      {} as never,
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      createExecutionDetails as never,
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      { execute: sinon.stub().resolves([]) } as never,
      { findOne: sinon.stub().resolves(null) } as never,
      {
        listLinkedIntegrationRefs: sinon
          .stub()
          .resolves([{ identifier: 'whatsapp-main', providerId: ChatProviderIdEnum.WhatsAppBusiness }]),
      } as never,
      { getFlag: sinon.stub().resolves(false) } as never,
      {} as never // msTeamsTokenService
    );

    const command = buildAgentCommand({ jobAgentId: 'agent_1' });
    (command.compileContext.subscriber as { phone?: string; channels?: unknown[] }).phone = '+15551234567';
    (command.compileContext.subscriber as { channels?: unknown[] }).channels = [];

    const result = await usecase.execute(command);

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledOnce(updateMessage);
    expect(updateMessage.firstCall.args[1]).to.deep.equal({
      $set: {
        identifier: 'wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI4QkY5',
        _agentId: 'agent_1',
      },
    });
  });

  it('gates to the agent-linked phone provider and drops other phone channels from fan-out', async () => {
    const chatHandlerSend = sinon.stub().resolves({
      id: 'wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI4QkY5',
      date: new Date().toISOString(),
    });
    const whatsappIntegration = {
      _id: 'integration_wa',
      identifier: 'whatsapp-main',
      providerId: ChatProviderIdEnum.WhatsAppBusiness,
      channel: ChannelTypeEnum.CHAT,
      credentials: { apiToken: 'token', phoneNumberIdentification: '123' },
    };

    sinon.stub(ChatFactory.prototype, 'getHandler').returns({
      send: chatHandlerSend,
      resolveCardContent: sinon.stub().resolves({ content: 'agent hello', nativePayload: {}, validation: [] }),
    } as never);

    const messageRepository = {
      create: sinon.stub().resolves({ _id: 'message_1' }),
      updateMessageStatus: sinon.stub().resolves(undefined),
      update: sinon.stub().resolves(undefined),
    };
    // Both WhatsApp and Sendblue have active integrations selectable for this subscriber's phone.
    const selectIntegration = {
      execute: sinon.stub().callsFake(async (command: { providerId?: string }) => {
        if (command.providerId === ChatProviderIdEnum.WhatsAppBusiness) {
          return { integration: whatsappIntegration };
        }
        if (command.providerId === ChatProviderIdEnum.Sendblue) {
          return {
            integration: { ...whatsappIntegration, _id: 'integration_sb', providerId: ChatProviderIdEnum.Sendblue },
          };
        }

        return null;
      }),
    };
    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };

    const usecase = new SendMessageChat(
      {} as never,
      messageRepository as never,
      {} as never,
      selectIntegration as never,
      {} as never,
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      createExecutionDetails as never,
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      { execute: sinon.stub().resolves([]) } as never,
      { findOne: sinon.stub().resolves(null) } as never,
      {
        listLinkedIntegrationRefs: sinon
          .stub()
          .resolves([{ identifier: 'whatsapp-main', providerId: ChatProviderIdEnum.WhatsAppBusiness }]),
      } as never,
      { getFlag: sinon.stub().resolves(false) } as never,
      {} as never // msTeamsTokenService
    );

    const command = buildAgentCommand({ jobAgentId: 'agent_1' });
    (command.compileContext.subscriber as { phone?: string; channels?: unknown[] }).phone = '+15551234567';
    (command.compileContext.subscriber as { channels?: unknown[] }).channels = [];

    const result = await usecase.execute(command);

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    // Only the agent-linked WhatsApp send fires — Sendblue is gated out, so no fan-out.
    sinon.assert.calledOnce(chatHandlerSend);
    const usedFallback = createExecutionDetails.execute
      .getCalls()
      .some((call) => call.args[0]?.detail === DetailEnum.CHAT_AGENT_CHANNELS_FALLBACK);
    expect(usedFallback).to.equal(false);
    expect(messageRepository.create.firstCall.args[0].providerId).to.equal(ChatProviderIdEnum.WhatsAppBusiness);
  });

  it('dispatches agent-assigned legacy WhatsApp via the linked integration, not another active WhatsApp of the same provider', async () => {
    const chatHandlerSend = sinon.stub().resolves({
      id: 'wamid.HBgLMTU1NTEyMzQ1NjcVAgARGBI4QkY5',
      date: new Date().toISOString(),
    });
    const linkedIntegration = {
      _id: 'integration_wa_linked',
      identifier: 'whatsapp-linked',
      providerId: ChatProviderIdEnum.WhatsAppBusiness,
      channel: ChannelTypeEnum.CHAT,
      credentials: { apiToken: 'linked-token', phoneNumberIdentification: '111' },
    };
    const otherActiveIntegration = {
      _id: 'integration_wa_other',
      identifier: 'whatsapp-other',
      providerId: ChatProviderIdEnum.WhatsAppBusiness,
      channel: ChannelTypeEnum.CHAT,
      credentials: { apiToken: 'other-token', phoneNumberIdentification: '222' },
    };

    let capturedIntegration: { identifier?: string; _id?: string } | undefined;
    sinon.stub(ChatFactory.prototype, 'getHandler').callsFake((integration) => {
      capturedIntegration = integration as { identifier?: string; _id?: string };

      return {
        send: chatHandlerSend,
        resolveCardContent: sinon.stub().resolves({ content: 'agent hello', nativePayload: {}, validation: [] }),
      } as never;
    });

    const messageRepository = {
      create: sinon.stub().resolves({ _id: 'message_1' }),
      updateMessageStatus: sinon.stub().resolves(undefined),
      update: sinon.stub().resolves(undefined),
    };
    const selectIntegration = {
      execute: sinon.stub().callsFake(async (command: { providerId?: string; identifier?: string }) => {
        if (command.identifier === 'whatsapp-linked') {
          return { integration: linkedIntegration };
        }
        if (command.providerId === ChatProviderIdEnum.WhatsAppBusiness) {
          return { integration: otherActiveIntegration };
        }

        return null;
      }),
    };
    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };

    const usecase = new SendMessageChat(
      {} as never,
      messageRepository as never,
      {} as never,
      selectIntegration as never,
      {} as never,
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      createExecutionDetails as never,
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      { execute: sinon.stub().resolves([]) } as never,
      { findOne: sinon.stub().resolves(null) } as never,
      {
        listLinkedIntegrationRefs: sinon
          .stub()
          .resolves([{ identifier: 'whatsapp-linked', providerId: ChatProviderIdEnum.WhatsAppBusiness }]),
      } as never,
      { getFlag: sinon.stub().resolves(false) } as never,
      {} as never // msTeamsTokenService
    );

    const command = buildAgentCommand({ jobAgentId: 'agent_1' });
    (command.compileContext.subscriber as { phone?: string; channels?: unknown[] }).phone = '+15551234567';
    (command.compileContext.subscriber as { channels?: unknown[] }).channels = [];

    const result = await usecase.execute(command);

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    sinon.assert.calledWithMatch(selectIntegration.execute, { identifier: 'whatsapp-linked' });
    expect(capturedIntegration?.identifier).to.equal('whatsapp-linked');
    expect(capturedIntegration?._id).to.equal('integration_wa_linked');
  });

  it('resolves the WhatsApp recipient from the agent-linked integration, not an override scoped to another integration', async () => {
    const chatHandlerSend = sinon.stub().resolves({ id: 'wamid.linked', date: new Date().toISOString() });
    const linkedIntegration = {
      _id: 'integration_wa_linked',
      identifier: 'whatsapp-linked',
      providerId: ChatProviderIdEnum.WhatsAppBusiness,
      channel: ChannelTypeEnum.CHAT,
      credentials: { apiToken: 'linked-token', phoneNumberIdentification: '111' },
    };
    const otherActiveIntegration = { ...linkedIntegration, _id: 'integration_wa_other', identifier: 'whatsapp-other' };

    sinon.stub(ChatFactory.prototype, 'getHandler').returns({
      send: chatHandlerSend,
      resolveCardContent: sinon.stub().resolves({ content: 'agent hello', nativePayload: {}, validation: [] }),
    } as never);

    const selectIntegration = {
      execute: sinon.stub().callsFake(async (command: { providerId?: string; identifier?: string }) => {
        if (command.identifier === 'whatsapp-linked') return { integration: linkedIntegration };
        if (command.providerId === ChatProviderIdEnum.WhatsAppBusiness) return { integration: otherActiveIntegration };

        return null;
      }),
    };

    const usecase = new SendMessageChat(
      {} as never,
      {
        create: sinon.stub().resolves({ _id: 'message_1' }),
        updateMessageStatus: sinon.stub().resolves(undefined),
        update: sinon.stub().resolves(undefined),
      } as never,
      {} as never,
      selectIntegration as never,
      {} as never,
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      { execute: sinon.stub().resolves([]) } as never,
      { findOne: sinon.stub().resolves(null) } as never,
      {
        listLinkedIntegrationRefs: sinon
          .stub()
          .resolves([{ identifier: 'whatsapp-linked', providerId: ChatProviderIdEnum.WhatsAppBusiness }]),
      } as never,
      { getFlag: sinon.stub().resolves(false) } as never,
      {} as never // msTeamsTokenService
    );

    const command = buildAgentCommand({ jobAgentId: 'agent_1' });
    (command.compileContext.subscriber as { phone?: string }).phone = '+15551234567';
    (command as { bridgeData: unknown }).bridgeData = {
      outputs: { body: 'agent hello' },
      providers: {
        [ChatProviderIdEnum.WhatsAppBusiness]: {
          [INTEGRATION_OVERRIDES_OUTPUT_KEY]: { 'whatsapp-other': { to: '+15550000999' } },
        },
      },
    };

    const result = await usecase.execute(command);

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    expect(chatHandlerSend.firstCall.args[0].channelData.endpoint.phoneNumber).to.equal('+15551234567');
  });

  it('persists templateIdentifier so workflow-origin hydration can name the workflow', async () => {
    const { usecase, messageRepository } = buildAgentUsecase({ jobAgentId: 'agent_1' });

    await usecase.execute(buildAgentCommand({ jobAgentId: 'agent_1' }));

    expect(messageRepository.create.firstCall.args[0].templateIdentifier).to.equal('wf-identifier');
  });
});

describe('SendMessageChat - phone-based provider recipient override (NV-9530)', () => {
  const whatsappIntegration = {
    _id: 'integration_wa',
    identifier: 'whatsapp-main',
    providerId: ChatProviderIdEnum.WhatsAppBusiness,
    channel: ChannelTypeEnum.CHAT,
    credentials: { apiToken: 'token', phoneNumberIdentification: '123' },
  };

  afterEach(() => {
    sinon.restore();
  });

  function buildUsecase() {
    const chatHandlerSend = sinon.stub().resolves({ id: 'wamid.1', date: new Date().toISOString() });
    sinon.stub(ChatFactory.prototype, 'getHandler').returns({
      send: chatHandlerSend,
      resolveCardContent: sinon.stub().resolves({ content: 'hello', nativePayload: {}, validation: [] }),
    } as never);

    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };
    const messageRepository = {
      create: sinon.stub().resolves({ _id: 'message_1' }),
      updateMessageStatus: sinon.stub().resolves(undefined),
      update: sinon.stub().resolves(undefined),
    };
    const selectIntegration = {
      execute: sinon
        .stub()
        .callsFake(async (command: { providerId?: string }) =>
          command.providerId === ChatProviderIdEnum.WhatsAppBusiness ? { integration: whatsappIntegration } : undefined
        ),
    };

    const usecase = new SendMessageChat(
      {} as never,
      messageRepository as never,
      {} as never,
      selectIntegration as never,
      {} as never,
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      createExecutionDetails as never,
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      { execute: sinon.stub().resolves(undefined) } as never,
      { execute: sinon.stub().resolves([]) } as never,
      { findOne: sinon.stub().resolves(null) } as never,
      { listLinkedIntegrationRefs: sinon.stub().resolves([]) } as never,
      { getFlag: sinon.stub().resolves(false) } as never,
      {} as never // msTeamsTokenService
    );

    return { usecase, chatHandlerSend, messageRepository, selectIntegration, createExecutionDetails };
  }

  function buildCommand(options: { phone?: string; overrides?: Record<string, unknown>; contextKeys?: string[] } = {}) {
    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload: {},
      overrides: (options.overrides ?? {}) as TriggerOverrides,
      transactionId: 'txn_1',
      notificationId: 'notif_1',
      _templateId: 'tpl_1',
      subscriberId: 'sub_1',
      _subscriberId: '_sub_1',
      jobId: 'job_1',
      tags: [],
      contextKeys: options.contextKeys ?? [],
      compileContext: {
        subscriber: {
          subscriberId: 'sub_1',
          locale: 'en',
          channels: [],
          ...(options.phone ? { phone: options.phone } : {}),
        },
      } as never,
      bridgeData: { outputs: { body: 'hello' } } as never,
      step: {
        stepId: 'step_1',
        template: { _id: 'mt_1', type: ChannelTypeEnum.CHAT, content: 'hello' },
      } as never,
      job: {
        _id: 'job_1',
        _environmentId: 'env_1',
        _organizationId: 'org_1',
        _subscriberId: '_sub_1',
        subscriberId: 'sub_1',
        _notificationId: 'notif_1',
        _templateId: 'tpl_1',
        transactionId: 'txn_1',
        identifier: 'wf-identifier',
        type: ChannelTypeEnum.CHAT,
        step: { stepId: 'step_1' },
        _agentId: null,
      } as never,
    });
  }

  it('sends to the override `to` when the subscriber has no phone', async () => {
    const { usecase, chatHandlerSend, messageRepository } = buildUsecase();

    const result = await usecase.execute(
      buildCommand({
        overrides: { providers: { [ChatProviderIdEnum.WhatsAppBusiness]: { to: '+15550001111' } } },
        contextKeys: ['tenant:acme'],
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(chatHandlerSend);
    expect(chatHandlerSend.firstCall.args[0].channelData.endpoint.phoneNumber).to.equal('+15550001111');
    expect(messageRepository.create.firstCall.args[0].phone).to.equal('+15550001111');
  });

  it('sends to a step-scoped override `to` when the subscriber has no phone', async () => {
    const { usecase, chatHandlerSend } = buildUsecase();

    const result = await usecase.execute(
      buildCommand({
        overrides: {
          steps: { step_1: { providers: { [ChatProviderIdEnum.WhatsAppBusiness]: { to: '+15550002222' } } } },
        },
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(chatHandlerSend.firstCall.args[0].channelData.endpoint.phoneNumber).to.equal('+15550002222');
  });

  it('prefers the override `to` over the subscriber phone', async () => {
    const { usecase, chatHandlerSend, messageRepository } = buildUsecase();

    await usecase.execute(
      buildCommand({
        phone: '+15551234567',
        overrides: { providers: { [ChatProviderIdEnum.WhatsAppBusiness]: { to: '+15550001111' } } },
      })
    );

    expect(chatHandlerSend.firstCall.args[0].channelData.endpoint.phoneNumber).to.equal('+15550001111');
    expect(messageRepository.create.firstCall.args[0].phone).to.equal('+15550001111');
  });

  it('falls back to the subscriber phone and drops a blank override `to`', async () => {
    const { usecase, chatHandlerSend } = buildUsecase();

    await usecase.execute(
      buildCommand({
        phone: '+15551234567',
        overrides: { providers: { [ChatProviderIdEnum.WhatsAppBusiness]: { to: '  ' } } },
      })
    );

    const sendArgs = chatHandlerSend.firstCall.args[0];
    expect(sendArgs.channelData.endpoint.phoneNumber).to.equal('+15551234567');
    expect(sendArgs.bridgeProviderData).to.not.have.property('to');
  });

  it('skips without looking up integrations when there is no phone and no phone-provider override', async () => {
    const { usecase, chatHandlerSend, selectIntegration, createExecutionDetails } = buildUsecase();

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SKIPPED);
    sinon.assert.notCalled(chatHandlerSend);
    sinon.assert.notCalled(selectIntegration.execute);
    sinon.assert.calledWithMatch(createExecutionDetails.execute, { detail: DetailEnum.SUBSCRIBER_NO_ACTIVE_CHANNEL });
  });

  it('skips when the only phone-provider override has a blank `to` and the subscriber has no phone', async () => {
    const { usecase, chatHandlerSend } = buildUsecase();

    const result = await usecase.execute(
      buildCommand({ overrides: { providers: { [ChatProviderIdEnum.WhatsAppBusiness]: { to: '' } } } })
    );

    expect(result.status).to.equal(SendMessageStatus.SKIPPED);
    sinon.assert.notCalled(chatHandlerSend);
  });
});

describe('SendMessageChat - trigger attachments marked for chat', () => {
  const pdf = Buffer.from('%PDF-1.7 report');

  const slackIntegration = {
    _id: 'integration_1',
    identifier: 'slack-main',
    providerId: ChatProviderIdEnum.Slack,
    channel: ChannelTypeEnum.CHAT,
    credentials: {},
  };

  const teamsIntegration = {
    _id: 'integration_2',
    identifier: 'teams-main',
    providerId: ChatProviderIdEnum.MsTeams,
    channel: ChannelTypeEnum.CHAT,
    credentials: { clientId: 'client_1', secretKey: 'secret_1', tenantId: 'home_tenant' },
  };

  const slackGroup = {
    integrationIdentifier: 'slack-main',
    providerId: ChatProviderIdEnum.Slack,
    channelData: [
      {
        identifier: 'slack-endpoint',
        type: ENDPOINT_TYPES.SLACK_CHANNEL,
        endpoint: { channelId: 'C123' },
        token: 'xoxb',
      },
    ],
  };

  const teamsGroup = {
    integrationIdentifier: 'teams-main',
    providerId: ChatProviderIdEnum.MsTeams,
    channelData: [
      {
        identifier: 'teams-endpoint',
        type: ENDPOINT_TYPES.MS_TEAMS_CHANNEL,
        endpoint: { teamId: 'team_1', channelId: '19:channel@thread.tacv2' },
        subscriberTenantId: 'customer_tenant',
        token: 'bot-token',
      },
    ],
  };

  afterEach(() => {
    sinon.restore();
  });

  function buildUsecase(
    options: {
      integration?: Record<string, unknown>;
      group?: Record<string, unknown>;
      getGraphToken?: sinon.SinonStub;
    } = {}
  ) {
    const { integration = slackIntegration, group = slackGroup } = options;
    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };
    const msTeamsTokenService = { getGraphToken: options.getGraphToken ?? sinon.stub().resolves('graph-token') };

    const usecase = new SendMessageChat(
      {} as never, // subscriberRepository
      { create: sinon.stub().resolves({ _id: 'message_1' }), update: sinon.stub().resolves(undefined) } as never,
      {} as never, // compileTemplate
      { execute: sinon.stub().resolves({ integration }) } as never,
      {} as never, // getNovuProviderCredentials
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
      createExecutionDetails as never,
      {} as never, // moduleRef
      { execute: sinon.stub().resolves(undefined) } as never, // sendWebhookMessage
      { execute: sinon.stub().resolves([group]) } as never,
      {} as never, // agentRepository
      {} as never, // agentIntegrationRepository
      { getFlag: sinon.stub().resolves(false) } as never,
      msTeamsTokenService as never
    );

    return { usecase, createExecutionDetails, msTeamsTokenService };
  }

  function stubHandler(
    sendFiles: sinon.SinonStub | null,
    send = sinon.stub().resolves({ id: 'C123:1.2', channel: 'C123' })
  ) {
    const handler = {
      send,
      resolveCardContent: sinon.stub().resolves({ content: 'hello', nativePayload: {}, validation: [] }),
      sendFiles: sendFiles ?? sinon.stub().resolves(null),
    };
    sinon.stub(ChatFactory.prototype, 'getHandler').returns(handler as never);

    return handler;
  }

  function buildCommand(attachments: unknown[]) {
    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload: { attachments },
      overrides: {},
      transactionId: 'txn_1',
      notificationId: 'notif_1',
      _templateId: 'tpl_1',
      subscriberId: 'sub_1',
      _subscriberId: '_sub_1',
      jobId: 'job_1',
      tags: [],
      contextKeys: [],
      compileContext: { subscriber: { subscriberId: 'sub_1', locale: 'en', channels: [] } } as never,
      bridgeData: { outputs: { body: 'Your report is ready' } } as never,
      step: { stepId: 'step_1', template: { _id: 'mt_1', type: ChannelTypeEnum.CHAT, content: 'hello' } } as never,
      job: {
        _id: 'job_1',
        _environmentId: 'env_1',
        _organizationId: 'org_1',
        _subscriberId: '_sub_1',
        subscriberId: 'sub_1',
        _notificationId: 'notif_1',
        _templateId: 'tpl_1',
        transactionId: 'txn_1',
        identifier: 'wf-identifier',
        type: ChannelTypeEnum.CHAT,
        step: { stepId: 'step_1' },
      } as never,
    });
  }

  function fileDetails(createExecutionDetails: { execute: sinon.SinonStub }) {
    return createExecutionDetails.execute
      .getCalls()
      .map((call) => call.args[0])
      .filter((detail) => [DetailEnum.CHAT_FILES_SENT, DetailEnum.CHAT_FILES_NOT_SENT].includes(detail.detail));
  }

  it('sends the files marked for chat right after the message, to the same place', async () => {
    const sendFiles = sinon.stub().resolves([{ name: 'report.pdf', status: 'sent' }]);
    const handler = stubHandler(sendFiles);
    const { usecase, createExecutionDetails } = buildUsecase();

    const result = await usecase.execute(
      buildCommand([
        { file: pdf, name: 'report.pdf', mime: 'application/pdf', channels: [ChannelTypeEnum.CHAT] },
        { file: pdf, name: 'email-only.pdf', mime: 'application/pdf' },
      ])
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(sendFiles);
    expect(handler.send.calledBefore(sendFiles)).to.equal(true);

    const [options] = sendFiles.firstCall.args;
    expect(options.files).to.deep.equal([{ name: 'report.pdf', mime: 'application/pdf', file: pdf }]);
    expect(options.sentMessage).to.deep.equal({ id: 'C123:1.2', channel: 'C123' });
    expect(options.channelData.endpoint).to.deep.equal({ channelId: 'C123' });

    const [detail] = fileDetails(createExecutionDetails);
    expect(detail.detail).to.equal(DetailEnum.CHAT_FILES_SENT);
    expect(detail.status).to.equal(ExecutionDetailsStatusEnum.SUCCESS);
    expect(JSON.parse(detail.raw).files).to.deep.equal([{ name: 'report.pdf', status: 'sent' }]);
  });

  it('does not touch files that are not marked for chat', async () => {
    const sendFiles = sinon.stub().resolves([]);
    stubHandler(sendFiles);
    const { usecase, createExecutionDetails } = buildUsecase();

    const result = await usecase.execute(buildCommand([{ file: pdf, name: 'invoice.pdf', mime: 'application/pdf' }]));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.notCalled(sendFiles);
    expect(fileDetails(createExecutionDetails)).to.have.length(0);
  });

  it('keeps the message sent and warns when the files fail', async () => {
    stubHandler(sinon.stub().rejects(new Error('socket hang up')));
    const { usecase, createExecutionDetails } = buildUsecase();

    const result = await usecase.execute(
      buildCommand([{ file: pdf, name: 'report.pdf', mime: 'application/pdf', channels: [ChannelTypeEnum.CHAT] }])
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const [detail] = fileDetails(createExecutionDetails);
    expect(detail.detail).to.equal(DetailEnum.CHAT_FILES_NOT_SENT);
    expect(detail.status).to.equal(ExecutionDetailsStatusEnum.WARNING);
    expect(JSON.parse(detail.raw).files).to.deep.equal([
      { name: 'report.pdf', status: 'failed', reason: 'socket hang up' },
    ]);
  });

  it('reports the files as skipped when the provider cannot send files', async () => {
    stubHandler(null);
    const { usecase, createExecutionDetails } = buildUsecase();

    await usecase.execute(
      buildCommand([{ file: pdf, name: 'report.pdf', mime: 'application/pdf', channels: [ChannelTypeEnum.CHAT] }])
    );

    const [detail] = fileDetails(createExecutionDetails);
    expect(detail.detail).to.equal(DetailEnum.CHAT_FILES_NOT_SENT);
    expect(JSON.parse(detail.raw).files).to.deep.equal([
      { name: 'report.pdf', status: 'skipped', reason: "Novu doesn't send files to slack yet." },
    ]);
  });

  it('reports a file that storage could not load instead of sending it', async () => {
    const sendFiles = sinon.stub().resolves([]);
    stubHandler(sendFiles);
    const { usecase, createExecutionDetails } = buildUsecase();

    await usecase.execute(
      buildCommand([{ file: null, name: 'gone.pdf', mime: 'application/pdf', channels: [ChannelTypeEnum.CHAT] }])
    );

    sinon.assert.notCalled(sendFiles);
    const [detail] = fileDetails(createExecutionDetails);
    expect(JSON.parse(detail.raw).files).to.deep.equal([
      { name: 'gone.pdf', status: 'failed', reason: "The file couldn't be loaded from Novu's storage." },
    ]);
  });

  it('hands Teams a Microsoft Graph token for the subscriber tenant, fetched only because there are files', async () => {
    const sendFiles = sinon.stub().resolves([{ name: 'report.pdf', status: 'sent' }]);
    stubHandler(sendFiles, sinon.stub().resolves({ id: 'activity_1' }));
    const { usecase, msTeamsTokenService } = buildUsecase({ integration: teamsIntegration, group: teamsGroup });

    await usecase.execute(
      buildCommand([{ file: pdf, name: 'report.pdf', mime: 'application/pdf', channels: [ChannelTypeEnum.CHAT] }])
    );

    sinon.assert.calledOnceWithExactly(msTeamsTokenService.getGraphToken, 'client_1', 'secret_1', 'customer_tenant');
    expect(sendFiles.firstCall.args[0].channelData.graphToken).to.equal('graph-token');
  });

  it('does not fetch a Graph token for Teams messages without files', async () => {
    stubHandler(sinon.stub().resolves([]), sinon.stub().resolves({ id: 'activity_1' }));
    const { usecase, msTeamsTokenService } = buildUsecase({ integration: teamsIntegration, group: teamsGroup });

    await usecase.execute(buildCommand([]));

    sinon.assert.notCalled(msTeamsTokenService.getGraphToken);
  });

  it('explains a missing Graph consent in the warning and still sends the Teams message', async () => {
    const consentError = Object.assign(new Error('Request failed with status code 400'), {
      response: {
        data: {
          error_description:
            'AADSTS65001: The user or administrator has not consented to use the application.\r\nTrace ID: 1\r\nCorrelation ID: 2',
        },
      },
    });
    const sendFiles = sinon.stub().resolves([]);
    stubHandler(sendFiles, sinon.stub().resolves({ id: 'activity_1' }));
    const { usecase, createExecutionDetails } = buildUsecase({
      integration: teamsIntegration,
      group: teamsGroup,
      getGraphToken: sinon.stub().rejects(consentError),
    });

    const result = await usecase.execute(
      buildCommand([{ file: pdf, name: 'report.pdf', mime: 'application/pdf', channels: [ChannelTypeEnum.CHAT] }])
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.notCalled(sendFiles);
    const [detail] = fileDetails(createExecutionDetails);
    expect(JSON.parse(detail.raw).files).to.deep.equal([
      {
        name: 'report.pdf',
        status: 'failed',
        reason:
          "Couldn't get Microsoft Graph access in tenant customer_tenant: AADSTS65001: The user or administrator has not consented to use the application.",
      },
    ]);
  });
});
