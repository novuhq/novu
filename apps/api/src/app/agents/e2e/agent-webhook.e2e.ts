import {
  AgentRepository,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  ContextRepository,
  ConversationActivitySenderTypeEnum,
  ConversationActivityTypeEnum,
  ConversationParticipantTypeEnum,
  ConversationStatusEnum,
  MessageRepository,
  NotificationRepository,
  SubscriberRepository,
  Types,
} from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import { testServer } from '@novu/testing';
import { expect } from 'chai';
import type { EmojiValue } from 'chat';
import sinon from 'sinon';
import { AgentConfigResolver } from '../channels/agent-config-resolver.service';
import { ChatInstanceRegistry } from '../conversation-runtime/ingress/chat-instance.registry';
import { AgentInboundHandler, InboundReactionEvent } from '../conversation-runtime/ingress/inbound-turn.handler';
import { AgentExecutionParams, BridgeExecutorService } from '../conversation-runtime/runtime/bridge-executor.service';
import { AgentEventEnum } from '../shared/enums/agent-event.enum';
import { AgentPlatformEnum } from '../shared/enums/agent-platform.enum';
import {
  AgentTestContext,
  activityRepository,
  conversationRepository,
  must,
  seedChannelEndpoint,
  setupAgentTestContext,
} from './helpers/agent-test-setup';
import { buildSlackAppMention, buildSlackChallenge, signSlackRequest } from './helpers/providers/slack';
import {
  findEmulatorChannel,
  findEmulatorUser,
  type SlackChannelSummary,
  type SlackUserSummary,
  startSlackEmulator,
} from './helpers/slack-emulator';

const WEBHOOK_SETTLE_TIMEOUT_MS = 10_000;
const WEBHOOK_SETTLE_POLL_MS = 50;
const WEBHOOK_SETTLE_GRACE_MS = 200;

async function pollFor<T>(
  fn: () => Promise<T | null | undefined>,
  timeoutMs: number,
  intervalMs = WEBHOOK_SETTLE_POLL_MS
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(
    `pollFor timed out after ${timeoutMs}ms${lastError ? `; last error: ${(lastError as Error).message}` : ''}`
  );
}

async function clearChatSdkInstances(): Promise<void> {
  const registry = testServer.getService(ChatInstanceRegistry);

  await registry.onModuleDestroy();
}

function mockEmoji(name: string): EmojiValue {
  return { name, toJSON: () => `{{emoji:${name}}}`, toString: () => `{{emoji:${name}}}` };
}

function mockSentMessage() {
  return {
    addReaction: async () => {},
    removeReaction: async () => {},
    edit: async () => mockSentMessage(),
    delete: async () => {},
  };
}

function mockThread(id: string, channelId = 'C_TEST') {
  return {
    id,
    channelId,
    isDM: false,
    startTyping: async () => {},
    subscribe: async () => {},
    unsubscribe: async () => {},
    toJSON: () => ({ id, platform: 'slack', channelId, serialized: true }),
    createSentMessageFromMessage: () => mockSentMessage(),
  };
}

function mockMessage(opts: { id?: string; userId: string; text: string; fullName?: string }) {
  return {
    id: opts.id ?? `msg-${Date.now()}`,
    text: opts.text,
    author: {
      userId: opts.userId,
      fullName: opts.fullName ?? 'Test User',
      userName: 'testuser',
      isBot: false,
    },
    isMention: true,
    metadata: { dateSent: new Date() },
  };
}

const agentRepository = new AgentRepository();

describe('Agent Webhook - inbound flow #novu-v2', () => {
  let ctx: AgentTestContext;
  let inboundHandler: AgentInboundHandler;
  let configResolver: AgentConfigResolver;
  let bridgeCalls: AgentExecutionParams[];
  let slackEmulatorUrl: string;

  before(async () => {
    process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = 'true';
    const emulator = await startSlackEmulator();
    slackEmulatorUrl = emulator.url;
  });

  beforeEach(async () => {
    ctx = await setupAgentTestContext();
    inboundHandler = testServer.getService(AgentInboundHandler);
    configResolver = testServer.getService(AgentConfigResolver);

    bridgeCalls = [];
    const bridgeExecutor = testServer.getService(BridgeExecutorService);
    sinon.stub(bridgeExecutor, 'execute').callsFake(async (params: AgentExecutionParams) => {
      bridgeCalls.push(params);
    });
  });

  afterEach(async () => {
    await waitForBridgeCallsToSettle();
    await clearChatSdkInstances();
    sinon.restore();
  });

  async function waitForBridgeCallsToSettle(timeoutMs = WEBHOOK_SETTLE_TIMEOUT_MS): Promise<void> {
    let stableCount = bridgeCalls.length;
    let stableSince = Date.now();
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, WEBHOOK_SETTLE_POLL_MS));

      const count = bridgeCalls.length;
      if (count === stableCount) {
        if (Date.now() - stableSince >= WEBHOOK_SETTLE_GRACE_MS) {
          return;
        }

        continue;
      }

      stableCount = count;
      stableSince = Date.now();
    }

    throw new Error(`Bridge calls did not settle within ${timeoutMs}ms (last count: ${bridgeCalls.length})`);
  }

  async function waitForBridgeCallCount(expected: number): Promise<void> {
    if (expected > 0) {
      await pollFor(async () => (bridgeCalls.length >= expected ? true : null), WEBHOOK_SETTLE_TIMEOUT_MS);
    }

    await waitForBridgeCallsToSettle();

    expect(bridgeCalls.length).to.equal(expected);
  }

  async function setAgentActive(active: boolean): Promise<void> {
    const res = await ctx.session.testAgent.patch(`/v1/agents/${ctx.agentIdentifier}`).send({ active });

    expect(res.status).to.equal(200);
    expect(res.body.data.active).to.equal(active);
  }

  async function postSlackAppMentionWebhook(opts: { userId: string; channel: string; threadTs: string }) {
    const body = JSON.stringify(buildSlackAppMention(opts));
    const timestamp = Math.floor(Date.now() / 1000);
    const headers = signSlackRequest(ctx.signingSecret, timestamp, body);

    const res = await ctx.session.testAgent
      .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
      .set(headers)
      .set('content-type', 'application/json')
      .send(body);

    expect(res.status).to.equal(200);

    return res;
  }

  async function invokeInbound(
    threadId: string,
    message: ReturnType<typeof mockMessage>,
    event = AgentEventEnum.ON_MESSAGE
  ) {
    const config = await configResolver.resolve(ctx.agentId, ctx.integrationIdentifier);
    const thread = mockThread(threadId);
    await inboundHandler.handle(ctx.agentId, config, thread as any, message as any, event);
  }

  describe('Slack challenge verification', () => {
    it('should respond to Slack url_verification challenge', async () => {
      const challenge = buildSlackChallenge('my-challenge-value');
      const body = JSON.stringify(challenge);
      const timestamp = Math.floor(Date.now() / 1000);
      const headers = signSlackRequest(ctx.signingSecret, timestamp, body);

      const res = await ctx.session.testAgent
        .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
        .set(headers)
        .set('content-type', 'application/json')
        .send(body);

      expect(res.status).to.equal(200);
      expect(res.text).to.contain('my-challenge-value');
    });

    // Publishing creates the target environment's agent inactive, and its request URL must still verify.
    it('should respond to the challenge while the agent is inactive', async () => {
      await new AgentRepository().update(
        {
          _id: ctx.agentId,
          _environmentId: ctx.session.environment._id,
          _organizationId: ctx.session.organization._id,
        },
        { $set: { active: false } }
      );
      const body = JSON.stringify(buildSlackChallenge('inactive-challenge'));
      const headers = signSlackRequest(ctx.signingSecret, Math.floor(Date.now() / 1000), body);

      const res = await ctx.session.testAgent
        .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
        .set(headers)
        .set('content-type', 'application/json')
        .send(body);

      expect(res.status).to.equal(200);
      expect(res.body).to.deep.equal({ challenge: 'inactive-challenge' });
    });

    it('should reject a challenge with an invalid signature', async () => {
      const body = JSON.stringify(buildSlackChallenge('forged-challenge'));
      const headers = signSlackRequest('wrong-secret', Math.floor(Date.now() / 1000), body);

      const res = await ctx.session.testAgent
        .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
        .set(headers)
        .set('content-type', 'application/json')
        .send(body);

      expect(res.status).to.equal(401);
      expect(res.text).to.not.contain('forged-challenge');
    });
  });

  describe('Conversation creation', () => {
    it('creates a conversation for an unknown Slack user without auto-provisioning (custom-code open Passes null)', async () => {
      const subscriberRepository = new SubscriberRepository();
      const channelEndpointRepository = new ChannelEndpointRepository();
      const threadId = `T_CREATE_${Date.now()}`;
      const msg = mockMessage({ userId: 'U_CREATOR', text: 'Hello agent', fullName: 'Alice Smith' });

      await invokeInbound(threadId, msg);

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      expect(conversation.status).to.equal(ConversationStatusEnum.ACTIVE);
      expect(conversation.channels[0].platformThreadId).to.equal(threadId);
      expect(conversation.messageCount).to.be.gte(1);

      const subParticipant = conversation.participants.find(
        (p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER
      );
      expect(subParticipant, 'custom-code must not auto-provision a subscriber').to.not.exist;

      const platformUserParticipant = must(
        conversation.participants.find((p) => p.type === ConversationParticipantTypeEnum.PLATFORM_USER),
        'platform user participant'
      );
      expect(platformUserParticipant.id).to.equal('slack:U_CREATOR');

      const agentParticipant = conversation.participants.find((p) => p.type === ConversationParticipantTypeEnum.AGENT);
      expect(agentParticipant).to.exist;

      const matchingSubscribers = await subscriberRepository.find({
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        'data.__novu_platformUserId': 'U_CREATOR',
      });
      expect(matchingSubscribers.length, 'no auto-provisioned Subscriber row').to.equal(0);

      const endpoint = await channelEndpointRepository.findByPlatformIdentity({
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        integrationIdentifier: ctx.integrationIdentifier,
        type: ENDPOINT_TYPES.SLACK_USER,
        endpointField: 'userId',
        endpointValue: 'U_CREATOR',
      });
      expect(endpoint, 'custom-code must not write a ChannelEndpoint').to.not.exist;

      const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
      expect(activities.length).to.be.gte(1);

      const userActivity = must(
        activities.find((a) => a.senderType === ConversationActivitySenderTypeEnum.PLATFORM_USER),
        'user activity'
      );
      expect(userActivity.content).to.equal('Hello agent');
    });

    it('should create participant as subscriber when channel endpoint exists', async () => {
      const subscriberRepository = new SubscriberRepository();
      const subscriber = await subscriberRepository.create({
        subscriberId: `sub-e2e-${Date.now()}`,
        firstName: 'E2E',
        lastName: 'Subscriber',
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      });

      await seedChannelEndpoint(ctx, 'U_LINKED', subscriber.subscriberId);

      const threadId = `T_SUB_${Date.now()}`;
      const msg = mockMessage({ userId: 'U_LINKED', text: 'Hi from subscriber' });

      await invokeInbound(threadId, msg);

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      const subParticipant = must(
        conversation.participants.find((p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER),
        'subscriber participant'
      );
      expect(subParticipant.id).to.equal(subscriber.subscriberId);

      const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
      const userActivity = must(
        activities.find((a) => a.content === 'Hi from subscriber'),
        'user activity'
      );
      expect(userActivity.senderType).to.equal(ConversationActivitySenderTypeEnum.SUBSCRIBER);
    });
  });

  describe('Thread handling', () => {
    it('should reuse existing conversation for messages in the same thread', async () => {
      const threadId = `T_REUSE_${Date.now()}`;

      await invokeInbound(threadId, mockMessage({ userId: 'U1', text: 'First message' }));
      await invokeInbound(threadId, mockMessage({ userId: 'U1', text: 'Second message' }), AgentEventEnum.ON_MESSAGE);

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      expect(conversation.messageCount).to.be.gte(2);

      const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
      expect(activities.length).to.be.gte(2);
    });
  });

  describe('Bridge call verification', () => {
    it('should fire bridge call with correct payload shape and subscriber data', async () => {
      const subscriberRepository = new SubscriberRepository();
      const subscriber = await subscriberRepository.create({
        subscriberId: `sub-bridge-${Date.now()}`,
        firstName: 'Bridge',
        lastName: 'Test',
        email: 'bridge@test.com',
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      });

      await seedChannelEndpoint(ctx, 'U_BRIDGE', subscriber.subscriberId);

      const threadId = `T_BRIDGE_${Date.now()}`;
      await invokeInbound(threadId, mockMessage({ userId: 'U_BRIDGE', text: 'Bridge test' }));

      expect(bridgeCalls.length).to.equal(1);
      const call = bridgeCalls[0];

      expect(call.event).to.equal(AgentEventEnum.ON_MESSAGE);
      expect(call.config.agentIdentifier).to.equal(ctx.agentIdentifier);
      expect(call.config.integrationIdentifier).to.equal(ctx.integrationIdentifier);
      expect(call.config.platform).to.equal('slack');
      expect(call.conversation).to.exist;
      expect(call.conversation._id).to.be.a('string');

      expect(call.subscriber).to.exist;
      const subscriberPayload = must(call.subscriber, 'subscriber');
      expect(subscriberPayload.subscriberId).to.equal(subscriber.subscriberId);
      expect(subscriberPayload.firstName).to.equal('Bridge');
      expect(subscriberPayload.email).to.equal('bridge@test.com');

      expect(call.message).to.exist;
      const messagePayload = must(call.message, 'message');
      expect(messagePayload.text).to.equal('Bridge test');

      expect(call.platformContext.threadId).to.equal(threadId);
      expect(call.platformContext.channelId).to.equal('C_TEST');
      expect(call.platformContext.isDM).to.equal(false);
      expect(call.workflowOrigin, 'no origin seeded on first touch').to.equal(null);
    });

    it('forwards a re-derived workflow origin on later turns via workflowOrigin', async () => {
      const subscriberRepository = new SubscriberRepository();
      const messageRepository = new MessageRepository();
      const notificationRepository = new NotificationRepository();
      const subscriber = await subscriberRepository.create({
        subscriberId: `sub-origin-${Date.now()}`,
        firstName: 'Origin',
        lastName: 'Test',
        email: 'origin@test.com',
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      });

      await seedChannelEndpoint(ctx, 'U_ORIGIN', subscriber.subscriberId);

      const threadId = `T_ORIGIN_${Date.now()}`;
      await invokeInbound(threadId, mockMessage({ userId: 'U_ORIGIN', text: 'first' }));
      await waitForBridgeCallCount(1);

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      const notification = await notificationRepository.create({
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        _subscriberId: subscriber._id,
        _templateId: new Types.ObjectId().toString(),
        transactionId: `txn-origin-${Date.now()}`,
        channels: [ChannelTypeEnum.CHAT],
        payload: { orderId: 'ORD-42' },
        to: { subscriberId: subscriber.subscriberId },
      });

      await messageRepository.create({
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        _subscriberId: subscriber._id,
        _agentId: ctx.agentId,
        _notificationId: notification._id,
        _templateId: notification._templateId,
        content: 'Your order ORD-42 shipped',
        templateIdentifier: 'order-shipped',
        identifier: `C_TEST:1777837477.371619`,
        channel: ChannelTypeEnum.CHAT,
        transactionId: notification.transactionId,
      });

      await conversationRepository.update(
        {
          _id: conversation._id,
          _environmentId: ctx.session.environment._id,
          _organizationId: ctx.session.organization._id,
        },
        { $set: { _notificationId: notification._id } }
      );

      bridgeCalls = [];
      await invokeInbound(threadId, mockMessage({ userId: 'U_ORIGIN', text: 'where is my order?' }));
      await waitForBridgeCallCount(1);

      expect(bridgeCalls[0].workflowOrigin?.data).to.deep.include({
        workflowIdentifier: 'order-shipped',
        notificationId: notification._id,
        payload: { orderId: 'ORD-42' },
        body: 'Your order ORD-42 shipped',
      });
      expect(bridgeCalls[0].workflowOrigin?.source).to.equal('existing');
    });

    it('Passes null subscriber in the bridge payload for first-time Slack senders on open custom-code', async () => {
      const threadId = `T_NOSUB_${Date.now()}`;
      await invokeInbound(threadId, mockMessage({ userId: 'U_UNKNOWN', text: 'No prior subscriber' }));

      expect(bridgeCalls.length).to.equal(1);
      expect(bridgeCalls[0].subscriber, 'custom-code open must Pass null, not auto-provision').to.equal(null);
    });
  });

  describe('Context bridge URL override', () => {
    const channelConnectionRepository = new ChannelConnectionRepository();
    const contextRepository = new ContextRepository();

    async function setWorkspaceContextKeys(contextKeys: string[]) {
      await channelConnectionRepository.update(
        {
          _environmentId: ctx.session.environment._id,
          _organizationId: ctx.session.organization._id,
          integrationIdentifier: ctx.integrationIdentifier,
          'workspace.id': 'W_TEAM',
        },
        { $set: { contextKeys } }
      );
    }

    async function createContext(type: string, id: string, bridgeUrl?: string) {
      await contextRepository.create({
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        type,
        id,
        key: `${type}:${id}`,
        data: {},
        ...(bridgeUrl ? { bridgeUrl } : {}),
      });
    }

    it('routes the bridge call to a resolved context bridgeUrl override', async () => {
      const overrideUrl = 'https://tenant-acme.example.com/api/novu';
      await createContext('tenant', 'wh-override-acme', overrideUrl);
      await setWorkspaceContextKeys(['tenant:wh-override-acme']);

      const threadId = `T_CTX_OVERRIDE_${Date.now()}`;
      const msg = { ...mockMessage({ userId: 'U_CTX', text: 'route me' }), raw: { team_id: 'W_TEAM' } };

      await invokeInbound(threadId, msg as any);

      expect(bridgeCalls.length).to.equal(1);
      expect(bridgeCalls[0].bridgeUrlOverride).to.equal(overrideUrl);
      expect(bridgeCalls[0].context).to.have.property('tenant');
    });

    it('leaves bridgeUrlOverride undefined when the resolved context has no bridgeUrl', async () => {
      await createContext('tenant', 'wh-plain-acme');
      await setWorkspaceContextKeys(['tenant:wh-plain-acme']);

      const threadId = `T_CTX_PLAIN_${Date.now()}`;
      const msg = { ...mockMessage({ userId: 'U_CTX2', text: 'no override' }), raw: { team_id: 'W_TEAM' } };

      await invokeInbound(threadId, msg as any);

      expect(bridgeCalls.length).to.equal(1);
      expect(bridgeCalls[0].bridgeUrlOverride).to.equal(undefined);
    });
  });

  describe('Several connections in one Slack workspace', () => {
    const channelConnectionRepository = new ChannelConnectionRepository();
    const channelEndpointRepository = new ChannelEndpointRepository();
    const contextRepository = new ContextRepository();

    function tenantScope() {
      return { _environmentId: ctx.session.environment._id, _organizationId: ctx.session.organization._id };
    }

    async function createTenant(id: string): Promise<string> {
      await contextRepository.create({ ...tenantScope(), type: 'tenant', id, key: `tenant:${id}`, data: {} });

      return `tenant:${id}`;
    }

    /** The setup's connection for W_TEAM, the older one. Writing it makes it newer, so call this first. */
    async function setUpOlderConnection(contextKeys: string[]) {
      const workspaceScope = {
        ...tenantScope(),
        integrationIdentifier: ctx.integrationIdentifier,
        'workspace.id': 'W_TEAM',
      };
      await channelConnectionRepository.update(workspaceScope, {
        $set: { contextKeys, auth: { accessToken: 'xoxb-revoked' } },
      });

      return must(await channelConnectionRepository.findOne(workspaceScope), 'setup connection');
    }

    /** Written after the setup's connection, as another organization's connect would be. */
    async function createNewerConnection(name: string, contextKeys: string[]) {
      return channelConnectionRepository.create({
        ...tenantScope(),
        identifier: `conn-e2e-${name}-${Date.now()}`,
        integrationIdentifier: ctx.integrationIdentifier,
        providerId: ChatProviderIdEnum.Slack,
        channel: ChannelTypeEnum.CHAT,
        contextKeys,
        workspace: { id: 'W_TEAM', name: 'Test Workspace' },
        auth: { accessToken: 'xoxb-newer' },
      });
    }

    function workspaceMessage(userId: string) {
      return { ...mockMessage({ userId, text: 'hello' }), raw: { team_id: 'W_TEAM' } };
    }

    it("uses the newest connection's bot token and tenant", async () => {
      await setUpOlderConnection([await createTenant('older-org')]);
      await createNewerConnection('newer', [await createTenant('newer-org')]);

      const token = await configResolver.resolveSlackBotToken(
        ctx.session.environment._id,
        ctx.session.organization._id,
        ctx.integrationIdentifier,
        'W_TEAM'
      );
      expect(token).to.equal('xoxb-newer');

      await invokeInbound(`T_NEWEST_${Date.now()}`, workspaceMessage('U_UNLINKED') as any);

      expect(bridgeCalls.length).to.equal(1);
      expect(bridgeCalls[0].context).to.deep.equal({ tenant: 'newer-org' });
    });

    it('uses the connection the author is linked under, not the oldest or the newest', async () => {
      await setUpOlderConnection([await createTenant('oldest-org')]);
      const linked = await createNewerConnection('linked', [await createTenant('linked-org')]);
      const subscriber = await new SubscriberRepository().create({
        ...tenantScope(),
        subscriberId: `sub-e2e-linked-${Date.now()}`,
      });
      await channelEndpointRepository.create({
        ...tenantScope(),
        identifier: `ep-e2e-linked-${Date.now()}`,
        integrationIdentifier: ctx.integrationIdentifier,
        connectionIdentifier: linked.identifier,
        providerId: ChatProviderIdEnum.Slack,
        channel: ChannelTypeEnum.CHAT,
        subscriberId: subscriber.subscriberId,
        contextKeys: [],
        type: ENDPOINT_TYPES.SLACK_USER,
        endpoint: { userId: 'U_LINKED_OLDER' },
      });
      await createNewerConnection('newest', [await createTenant('newest-org')]);

      await invokeInbound(`T_LINKED_${Date.now()}`, workspaceMessage('U_LINKED_OLDER') as any);

      expect(bridgeCalls.length).to.equal(1);
      expect(bridgeCalls[0].context).to.deep.equal({ tenant: 'linked-org' });
      expect(bridgeCalls[0].subscriber?.subscriberId).to.equal(subscriber.subscriberId);
    });
  });

  describe('Security', () => {
    it('should reject requests with invalid Slack signature', async () => {
      const body = JSON.stringify({ type: 'event_callback', event: { type: 'app_mention' } });
      const timestamp = Math.floor(Date.now() / 1000);
      const headers = signSlackRequest('wrong-secret', timestamp, body);

      const res = await ctx.session.testAgent
        .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
        .set(headers)
        .set('content-type', 'application/json')
        .send(body);

      expect(res.status).to.not.equal(200);
    });

    it('should return 404 for an agent id that is not an ObjectId', async () => {
      const probe = encodeURIComponent('{"$ne":""}');

      const res = await ctx.session.testAgent.get(`/v1/agents/${probe}/webhook/${probe}`);

      expect(res.status).to.equal(404);
    });
  });

  describe('Inactive agent', () => {
    let slackChannel: SlackChannelSummary;
    let slackUser: SlackUserSummary;

    before(async () => {
      slackChannel = await findEmulatorChannel(slackEmulatorUrl, 'incidents');
      slackUser = await findEmulatorUser(slackEmulatorUrl, 'e2e@novu.test');
    });

    beforeEach(async () => {
      // The Slack emulator returns 404 for assistant.threads.setStatus; awaiting
      // acknowledgeOnReceived can block inbound processing long enough to flake.
      await agentRepository.update(
        { _id: ctx.agentId, _environmentId: ctx.session.environment._id },
        { $set: { 'behavior.acknowledgeOnReceived': false } }
      );
    });

    it('should return 200 and not process inbound when agent is inactive', async () => {
      await setAgentActive(false);

      await postSlackAppMentionWebhook({
        userId: slackUser.id,
        channel: slackChannel.id,
        threadTs: `${Math.floor(Date.now() / 1000)}.000200`,
      });

      await waitForBridgeCallCount(0);
    });

    it('should process inbound again after reactivation', async () => {
      await setAgentActive(false);
      await setAgentActive(true);

      await postSlackAppMentionWebhook({
        userId: slackUser.id,
        channel: slackChannel.id,
        threadTs: `${Math.floor(Date.now() / 1000)}.000300`,
      });

      await waitForBridgeCallCount(1);
    });
  });

  describe('Conversation lifecycle', () => {
    it('should reopen resolved conversation on new inbound message', async () => {
      const threadId = `T_REOPEN_${Date.now()}`;

      await invokeInbound(threadId, mockMessage({ userId: 'U_REOPEN', text: 'Initial' }));

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );
      expect(conversation.status).to.equal(ConversationStatusEnum.ACTIVE);

      await conversationRepository.updateStatus(
        ctx.session.environment._id,
        ctx.session.organization._id,
        conversation._id,
        ConversationStatusEnum.RESOLVED
      );

      await invokeInbound(threadId, mockMessage({ userId: 'U_REOPEN', text: 'Reopening' }), AgentEventEnum.ON_MESSAGE);

      const reopened = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'reopened conversation'
      );
      expect(reopened.status).to.equal(ConversationStatusEnum.ACTIVE);
      expect(reopened._id).to.equal(conversation._id);
    });

    it('reuses the PLATFORM_USER participant across subsequent inbound messages from the same unresolved Slack user', async () => {
      const threadId = `T_REUSE_PLATFORM_${Date.now()}`;

      await invokeInbound(threadId, mockMessage({ userId: 'U_REUSE', text: 'First mention', fullName: 'Bob' }));

      const conversationAfterFirst = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation after first'
      );

      const firstPlatformParticipant = must(
        conversationAfterFirst.participants.find((p) => p.type === ConversationParticipantTypeEnum.PLATFORM_USER),
        'platform user participant'
      );
      expect(firstPlatformParticipant.id).to.equal('slack:U_REUSE');

      await invokeInbound(
        threadId,
        mockMessage({ userId: 'U_REUSE', text: 'Second mention', fullName: 'Bob' }),
        AgentEventEnum.ON_MESSAGE
      );

      const conversationAfterSecond = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation after second'
      );

      const platformParticipants = conversationAfterSecond.participants.filter(
        (p) => p.type === ConversationParticipantTypeEnum.PLATFORM_USER
      );
      expect(platformParticipants.length, 'no duplicate PLATFORM_USER participant').to.equal(1);
      expect(platformParticipants[0].id).to.equal('slack:U_REUSE');

      const subParticipants = conversationAfterSecond.participants.filter(
        (p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER
      );
      expect(subParticipants.length, 'custom-code must not auto-provision').to.equal(0);
    });
  });

  describe('Reaction handling', () => {
    async function invokeReaction(threadId: string, reaction: InboundReactionEvent) {
      const config = await configResolver.resolve(ctx.agentId, ctx.integrationIdentifier);
      await inboundHandler.handleReaction(ctx.agentId, config, reaction);
    }

    it('should fire ON_REACTION bridge call for an existing conversation', async () => {
      const threadId = `T_REACT_${Date.now()}`;
      const msg = mockMessage({ userId: 'U_REACT', text: 'React to this' });

      await invokeInbound(threadId, msg);
      bridgeCalls = [];

      const reactionEvent: InboundReactionEvent = {
        emoji: mockEmoji('thumbs_up'),
        added: true,
        messageId: msg.id,
        message: msg as any,
        thread: mockThread(threadId) as any,
      };

      await invokeReaction(threadId, reactionEvent);

      expect(bridgeCalls.length).to.equal(1);
      const call = bridgeCalls[0];
      expect(call.event).to.equal(AgentEventEnum.ON_REACTION);
      const reaction = must(call.reaction, 'reaction');
      expect(reaction.emoji).to.equal('thumbs_up');
      expect(reaction.added).to.equal(true);
      expect(reaction.messageId).to.equal(msg.id);
    });

    it('should skip reaction when no conversation exists for the thread', async () => {
      const reactionEvent: InboundReactionEvent = {
        emoji: mockEmoji('wave'),
        added: true,
        messageId: 'msg-orphan',
        thread: mockThread(`T_NOCONV_${Date.now()}`) as any,
      };

      await invokeReaction('ignored', reactionEvent);

      expect(bridgeCalls.length).to.equal(0);
    });

    it('should skip reaction when thread context is missing', async () => {
      const reactionEvent: InboundReactionEvent = {
        emoji: mockEmoji('fire'),
        added: false,
        messageId: 'msg-no-thread',
      };

      await invokeReaction('ignored', reactionEvent);

      expect(bridgeCalls.length).to.equal(0);
    });

    it('should include sourceMessage in reaction bridge call', async () => {
      const threadId = `T_REACT_MSG_${Date.now()}`;
      const msg = mockMessage({ userId: 'U_REACT_MSG', text: 'Source message test', fullName: 'Jane Doe' });

      await invokeInbound(threadId, msg);
      bridgeCalls = [];

      const reactionEvent: InboundReactionEvent = {
        emoji: mockEmoji('tada'),
        added: true,
        messageId: msg.id,
        message: msg as any,
        thread: mockThread(threadId) as any,
      };

      await invokeReaction(threadId, reactionEvent);

      expect(bridgeCalls.length).to.equal(1);
      const call = bridgeCalls[0];
      const reaction = must(call.reaction, 'reaction');
      const sourceMessage = must(reaction.sourceMessage, 'source message');
      expect(sourceMessage.text).to.equal('Source message test');
      expect(sourceMessage.author.fullName).to.equal('Jane Doe');
    });

    it('should persist a reaction activity against the source message', async () => {
      const threadId = `T_REACT_NOACT_${Date.now()}`;
      const msg = mockMessage({ userId: 'U_REACT2', text: 'Activity test' });

      await invokeInbound(threadId, msg);

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );
      const activitiesBefore = await activityRepository.findByConversation(
        ctx.session.environment._id,
        conversation._id
      );

      const reactionEvent: InboundReactionEvent = {
        emoji: mockEmoji('heart'),
        added: true,
        messageId: msg.id,
        message: msg as any,
        thread: mockThread(threadId) as any,
      };

      await invokeReaction(threadId, reactionEvent);

      const activitiesAfter = await activityRepository.findByConversation(
        ctx.session.environment._id,
        conversation._id
      );
      expect(activitiesAfter.length).to.equal(activitiesBefore.length + 1);

      const reactionActivity = must(
        activitiesAfter.find((activity) => activity.type === ConversationActivityTypeEnum.REACTION),
        'reaction activity'
      );
      expect(reactionActivity.content).to.equal('heart');
      expect(reactionActivity.platformMessageId).to.equal(msg.id);
      expect((reactionActivity.richContent as any)?.reaction).to.deep.equal({ emoji: 'heart', added: true });
    });
  });

  describe('Email subscriber resolution', () => {
    async function invokeEmailInbound(email: string, text: string, auth: { dkim?: string; spf?: string } = {}) {
      const baseConfig = await configResolver.resolve(ctx.agentId, ctx.integrationIdentifier);
      const config = {
        ...baseConfig,
        platform: AgentPlatformEnum.EMAIL,
      };
      const threadId = `email:${encodeURIComponent(email)}:abc123`;
      const thread = {
        id: threadId,
        channelId: `email:${email}`,
        isDM: true,
        startTyping: async () => {},
        subscribe: async () => {},
        post: async () => mockSentMessage(),
        createSentMessageFromMessage: () => mockSentMessage(),
        toJSON: () => ({ id: threadId }),
      };
      // Inbound-mail forwards DKIM/SPF verdicts on `message.raw`; default to a
      // verified sender and let callers spoof by passing failing verdicts.
      const { dkim = 'pass', spf = 'pass' } = auth;
      const message = { ...mockMessage({ userId: email, text, fullName: 'Email User' }), raw: { dkim, spf } };

      await inboundHandler.handle(ctx.agentId, config, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      return threadId;
    }

    it('should create participant as subscriber when subscriber.email matches inbound author.userId', async () => {
      const subscriberRepository = new SubscriberRepository();
      const subscriber = await subscriberRepository.create({
        subscriberId: `sub-email-e2e-${Date.now()}`,
        firstName: 'Email',
        lastName: 'Subscriber',
        email: 'agent-inbound@example.com',
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      });

      const threadId = await invokeEmailInbound('agent-inbound@example.com', 'Hello from email');

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      const subParticipant = must(
        conversation.participants.find((p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER),
        'subscriber participant'
      );
      expect(subParticipant.id).to.equal(subscriber.subscriberId);

      const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
      const userActivity = must(
        activities.find((a) => a.content === 'Hello from email'),
        'user activity'
      );
      expect(userActivity.senderType).to.equal(ConversationActivitySenderTypeEnum.SUBSCRIBER);
    });

    it('should not attach Mixed@Example.com when inbound is lowercased; custom-code open Passes null', async () => {
      const mixedCaseSubscriber = await new SubscriberRepository().create({
        subscriberId: `sub-email-case-${Date.now()}`,
        firstName: 'Email',
        lastName: 'Case',
        email: 'Mixed@Example.com',
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      });

      const threadId = await invokeEmailInbound('mixed@example.com', 'Exact lowercase lookup');

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      // Lookup is exact on the normalized inbound address, so Mixed@Example.com
      // must not win. Custom-code open does not auto-provision — Pass null.
      const subParticipant = conversation.participants.find(
        (p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER
      );
      expect(subParticipant, 'must not attach Mixed@Example.com or auto-provision').to.not.exist;

      const platformParticipant = must(
        conversation.participants.find((p) => p.type === ConversationParticipantTypeEnum.PLATFORM_USER),
        'platform user participant'
      );
      expect(platformParticipant.id).to.equal('email:mixed@example.com');
      expect(platformParticipant.id).to.not.equal(mixedCaseSubscriber.subscriberId);
    });

    it('should not map a spoofed (DKIM/SPF-failed) sender onto a matching subscriber', async () => {
      const victimEmail = `victim-${Date.now()}@example.com`;
      const victim = await new SubscriberRepository().create({
        subscriberId: `sub-email-spoof-${Date.now()}`,
        firstName: 'Victim',
        lastName: 'Subscriber',
        email: victimEmail,
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      });

      // Attacker forges `From: victim@…` but the message fails authentication.
      const threadId = await invokeEmailInbound(victimEmail, 'Run a privileged tool', {
        dkim: 'failed',
        spf: 'failed',
      });

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      // The spoofed sender must NOT assume the victim's subscriber identity.
      const subParticipant = conversation.participants.find(
        (p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER
      );
      expect(subParticipant).to.not.exist;

      const platformParticipant = must(
        conversation.participants.find((p) => p.type === ConversationParticipantTypeEnum.PLATFORM_USER),
        'platform user participant'
      );
      expect(platformParticipant.id).to.equal(`email:${victimEmail}`);

      const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
      const userActivity = must(
        activities.find((a) => a.content === 'Run a privileged tool'),
        'user activity'
      );
      expect(userActivity.senderType).to.equal(ConversationActivitySenderTypeEnum.PLATFORM_USER);
      expect(userActivity.senderId).to.not.equal(victim.subscriberId);
    });
  });

  describe('WhatsApp subscriber resolution', () => {
    async function invokeWhatsAppInbound(phone: string, text: string) {
      const baseConfig = await configResolver.resolve(ctx.agentId, ctx.integrationIdentifier);
      const config = {
        ...baseConfig,
        platform: AgentPlatformEnum.WHATSAPP,
      };
      const threadId = `whatsapp:${phone}`;
      const thread = {
        id: threadId,
        channelId: threadId,
        isDM: true,
        startTyping: async () => {},
        subscribe: async () => {},
        post: async () => mockSentMessage(),
        createSentMessageFromMessage: () => mockSentMessage(),
        toJSON: () => ({ id: threadId }),
      };
      const message = mockMessage({ userId: phone, text, fullName: 'WhatsApp User' });

      await inboundHandler.handle(ctx.agentId, config, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      return threadId;
    }

    it('should create participant as subscriber when subscriber.phone matches inbound author.userId', async () => {
      const subscriberRepository = new SubscriberRepository();
      const subscriber = await subscriberRepository.create({
        subscriberId: `sub-wa-e2e-${Date.now()}`,
        firstName: 'WhatsApp',
        lastName: 'Subscriber',
        phone: '+972541111111',
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      });

      const threadId = await invokeWhatsAppInbound('972541111111', 'Hello from WhatsApp');

      const conversation = must(
        await conversationRepository.findByPlatformThread(
          ctx.session.environment._id,
          ctx.session.organization._id,
          ctx.agentId,
          ctx.integrationId,
          threadId
        ),
        'conversation'
      );

      const subParticipant = must(
        conversation.participants.find((p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER),
        'subscriber participant'
      );
      expect(subParticipant.id).to.equal(subscriber.subscriberId);

      const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
      const userActivity = must(
        activities.find((a) => a.content === 'Hello from WhatsApp'),
        'user activity'
      );
      expect(userActivity.senderType).to.equal(ConversationActivitySenderTypeEnum.SUBSCRIBER);
    });
  });
});
