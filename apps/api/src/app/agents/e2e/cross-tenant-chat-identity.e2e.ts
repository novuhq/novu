import { encryptCredentials } from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  AgentRepository,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  ConversationActivityRepository,
  ConversationParticipantTypeEnum,
  ConversationRepository,
  ConversationStatusEnum,
  IntegrationRepository,
  SubscriberRepository,
} from '@novu/dal';
import type { AgentSubscriber } from '@novu/framework';
import { AgentSubscriberAccessEnum, ChannelTypeEnum, ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import { testServer } from '@novu/testing';
import { expect } from 'chai';
import type { EmojiValue, Message, Thread } from 'chat';
import sinon from 'sinon';
import { AgentConfigResolver, type ResolvedAgentConfig } from '../channels/agent-config-resolver.service';
import { ChatInstanceRegistry } from '../conversation-runtime/ingress/chat-instance.registry';
import type { InboundReactionEvent } from '../conversation-runtime/ingress/inbound-turn.handler';
import { AgentInboundHandler } from '../conversation-runtime/ingress/inbound-turn.handler';
import { PlatformEventIngress } from '../conversation-runtime/platform-events/platform-event.ingress';
import {
  type AgentExecutionParams,
  BridgeExecutorService,
} from '../conversation-runtime/runtime/bridge-executor.service';
import type { ConversationTurn } from '../conversation-runtime/runtime/conversation-turn';
import { ManagedRuntime } from '../managed-runtime/managed.runtime';
import { AgentEventEnum } from '../shared/enums/agent-event.enum';
import { AgentPlatformEnum } from '../shared/enums/agent-platform.enum';
import {
  type AgentTestContext,
  activityRepository,
  conversationRepository,
  must,
  setupAgentTestContext,
} from './helpers/agent-test-setup';
import { buildSlackAppMention, signSlackRequest } from './helpers/providers/slack';
import { findEmulatorChannel, findEmulatorUser, startSlackEmulator } from './helpers/slack-emulator';

/**
 * Security property: a Slack or Teams user linked in one workspace of a shared integration must not be
 * loaded, admitted, or handed to the agent as that subscriber when the same platform user id arrives
 * from a different workspace. Covers inbound messages, thread history, actions, reactions, managed
 * auto-provision (including a lost race against the existing row), and forwarded platform events.
 */

const WORKSPACE_A = 'T_CUSTOMER_A';
const WORKSPACE_B = 'T_CUSTOMER_B';
const TENANT_A = 'tenant-customer-a';
const TENANT_B = 'tenant-customer-b';
const CUSTOMER_A_EMAIL = 'workspace-a-subscriber@example.com';
const CUSTOMER_A_PHONE = '+15555550100';
const CUSTOMER_A_PROFILE = 'workspace-a-only';

const agentRepository = new AgentRepository();
const subscriberRepository = new SubscriberRepository();
const channelEndpointRepository = new ChannelEndpointRepository();
const channelConnectionRepository = new ChannelConnectionRepository();
const agentIntegrationRepository = new AgentIntegrationRepository();
const integrationRepository = new IntegrationRepository();

interface CustomerA {
  subscriberId: string;
  email: string;
  phone: string;
}

interface BoundIdentity {
  subscriberId?: string | null;
  email?: string | null;
  phone?: string | null;
  data?: Record<string, unknown> | null;
}

describe('Cross-tenant Slack and Teams subscriber binding #novu-v2', () => {
  let ctx: AgentTestContext;
  let inboundHandler: AgentInboundHandler;
  let configResolver: AgentConfigResolver;
  let bridgeCalls: AgentExecutionParams[];
  let managedTurns: ConversationTurn[];

  beforeEach(async () => {
    ctx = await setupAgentTestContext();
    inboundHandler = testServer.getService(AgentInboundHandler);
    configResolver = testServer.getService(AgentConfigResolver);
    bridgeCalls = [];
    managedTurns = [];

    sinon
      .stub(testServer.getService(BridgeExecutorService), 'execute')
      .callsFake(async (params: AgentExecutionParams) => {
        bridgeCalls.push(params);
      });
    sinon.stub(testServer.getService(ManagedRuntime), 'dispatch').callsFake(async (turn: ConversationTurn) => {
      managedTurns.push(turn);
    });

    await channelConnectionRepository.create({
      identifier: `conn-a-${Date.now()}`,
      _environmentId: ctx.session.environment._id,
      _organizationId: ctx.session.organization._id,
      integrationIdentifier: ctx.integrationIdentifier,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      contextKeys: [],
      workspace: { id: WORKSPACE_A, name: 'Customer A' },
      auth: { accessToken: 'placeholder-slack-bot-token' },
    });
    await channelConnectionRepository.create({
      identifier: `conn-b-${Date.now()}`,
      _environmentId: ctx.session.environment._id,
      _organizationId: ctx.session.organization._id,
      integrationIdentifier: ctx.integrationIdentifier,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      contextKeys: [],
      workspace: { id: WORKSPACE_B, name: 'Customer B' },
      auth: { accessToken: 'placeholder-slack-bot-token' },
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  async function slackConfig(): Promise<ResolvedAgentConfig> {
    return configResolver.resolve(ctx.agentId, ctx.integrationIdentifier);
  }

  async function setSubscriberAccess(access: AgentSubscriberAccessEnum): Promise<void> {
    await agentRepository.update(
      {
        _id: ctx.agentId,
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      },
      { $set: { 'behavior.subscriberAccess': access } }
    );
  }

  async function enableManagedOpenAccess(): Promise<void> {
    await agentRepository.update(
      {
        _id: ctx.agentId,
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
      },
      {
        $set: {
          runtime: 'managed',
          managedRuntime: { providerId: 'anthropic', externalAgentId: 'ext-cross-tenant' },
          'behavior.subscriberAccess': AgentSubscriberAccessEnum.OPEN,
        },
      }
    );
  }

  async function linkCustomerA(params: {
    platformUserId: string;
    connectionIdentifier?: string;
    type?: typeof ENDPOINT_TYPES.SLACK_USER | typeof ENDPOINT_TYPES.MS_TEAMS_USER;
    integrationIdentifier?: string;
    providerId?: ChatProviderIdEnum;
    endpoint?: Record<string, string>;
  }): Promise<CustomerA> {
    const subscriberId = `sub-customer-a-${params.platformUserId}-${Date.now()}`;
    await subscriberRepository.create({
      subscriberId,
      firstName: 'Avery',
      lastName: 'CustomerA',
      email: CUSTOMER_A_EMAIL,
      phone: CUSTOMER_A_PHONE,
      data: { customerProfile: CUSTOMER_A_PROFILE },
      _environmentId: ctx.session.environment._id,
      _organizationId: ctx.session.organization._id,
    });
    await channelEndpointRepository.create({
      identifier: `ep-${params.platformUserId}-${Date.now()}`,
      _environmentId: ctx.session.environment._id,
      _organizationId: ctx.session.organization._id,
      integrationIdentifier: params.integrationIdentifier ?? ctx.integrationIdentifier,
      ...(params.connectionIdentifier ? { connectionIdentifier: params.connectionIdentifier } : {}),
      providerId: params.providerId ?? ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      subscriberId,
      contextKeys: [],
      type: params.type ?? ENDPOINT_TYPES.SLACK_USER,
      endpoint: params.endpoint ?? { userId: params.platformUserId },
    });

    return { subscriberId, email: CUSTOMER_A_EMAIL, phone: CUSTOMER_A_PHONE };
  }

  async function connectionIdentifier(workspaceId: string, integrationIdentifier = ctx.integrationIdentifier) {
    const connection = must(
      await channelConnectionRepository.findOne({
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        integrationIdentifier,
        'workspace.id': workspaceId,
      }),
      `connection ${workspaceId}`
    );

    return connection.identifier;
  }

  function slackMessage(userId: string, text: string, workspaceId: string, id = `msg-${Date.now()}`): Message {
    return {
      id,
      text,
      author: { userId, fullName: 'Shared User', userName: 'shared', isBot: false },
      isMention: true,
      metadata: { dateSent: new Date() },
      raw: { team_id: workspaceId, event: { team: workspaceId, user: userId, type: 'app_mention' } },
    } as Message;
  }

  function slackThread(id: string): Thread {
    return {
      id,
      channelId: 'C_OTHER_WORKSPACE',
      isDM: false,
      startTyping: async () => {},
      subscribe: async () => {},
      unsubscribe: async () => {},
      post: async () => ({ id: 'reply' }),
      messages: undefined,
      toJSON: () => ({ id, platform: 'slack', channelId: 'C_OTHER_WORKSPACE', serialized: true }),
    } as unknown as Thread;
  }

  function boundIdentities(): (BoundIdentity | null)[] {
    return [
      ...bridgeCalls.map((call) => call.subscriber as AgentSubscriber | null),
      ...managedTurns.map((turn) => turn.subscriber),
    ];
  }

  async function assertWorkspaceBDoesNotActAsCustomerA(threadId: string, customerA: CustomerA): Promise<void> {
    const conversation = await conversationRepository.findByPlatformThread(
      ctx.session.environment._id,
      ctx.session.organization._id,
      ctx.agentId,
      ctx.integrationId,
      threadId
    );

    for (const identity of boundIdentities()) {
      expect(identity?.subscriberId, 'agent subscriber').to.not.equal(customerA.subscriberId);
      expect(identity?.email, 'subscriber email').to.not.equal(customerA.email);
      expect(identity?.phone, 'subscriber phone').to.not.equal(customerA.phone);
      expect(identity?.data?.customerProfile, 'subscriber profile').to.not.equal(CUSTOMER_A_PROFILE);
    }

    if (!conversation) {
      return;
    }

    const subscriberParticipants = conversation.participants.filter(
      (participant) => participant.type === ConversationParticipantTypeEnum.SUBSCRIBER
    );
    for (const participant of subscriberParticipants) {
      expect(participant.id, 'conversation participant').to.not.equal(customerA.subscriberId);
    }

    const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
    for (const activity of activities) {
      expect(activity.senderId, 'activity sender').to.not.equal(customerA.subscriberId);
    }
  }

  it('does not bind a Slack user linked in another workspace when that user messages this workspace', async () => {
    await enableManagedOpenAccess();
    const platformUserId = 'U_LINKED_OTHER_WS';
    const customerA = await linkCustomerA({
      platformUserId,
      connectionIdentifier: await connectionIdentifier(WORKSPACE_A),
    });
    const threadId = `T_MSG_B_${Date.now()}`;
    const message = slackMessage(platformUserId, 'hello from workspace B', WORKSPACE_B);

    await inboundHandler.handle(
      ctx.agentId,
      await slackConfig(),
      slackThread(threadId),
      message,
      AgentEventEnum.ON_MESSAGE
    );

    const conversation = must(
      await conversationRepository.findByPlatformThread(
        ctx.session.environment._id,
        ctx.session.organization._id,
        ctx.agentId,
        ctx.integrationId,
        threadId
      ),
      'workspace B conversation'
    );
    expect(conversation.channels[0].workspace?.id).to.equal(WORKSPACE_B);
    await assertWorkspaceBDoesNotActAsCustomerA(threadId, customerA);
  });

  it('keeps binding a link that names no workspace, as existing customers rely on', async () => {
    const platformUserId = 'U_UNSCOPED';
    const customerA = await linkCustomerA({ platformUserId });

    await inboundHandler.handle(
      ctx.agentId,
      await slackConfig(),
      slackThread(`T_UNSCOPED_B_${Date.now()}`),
      slackMessage(platformUserId, 'unscoped user in workspace B', WORKSPACE_B),
      AgentEventEnum.ON_MESSAGE
    );

    expect(boundIdentities().map((identity) => identity?.subscriberId)).to.deep.equal([customerA.subscriberId]);
  });

  it('does not admit thread history from a user linked only in another workspace', async () => {
    await setSubscriberAccess(AgentSubscriberAccessEnum.RESTRICTED);
    const platformUserId = 'U_HISTORY';
    const customerA = await linkCustomerA({
      platformUserId,
      connectionIdentifier: await connectionIdentifier(WORKSPACE_A),
    });
    const currentId = `msg-current-${Date.now()}`;
    const prior = slackMessage(
      platformUserId,
      'earlier note from the other workspace',
      WORKSPACE_B,
      `msg-prior-${Date.now()}`
    );
    const current = slackMessage(platformUserId, 'mention in workspace B', WORKSPACE_B, currentId);
    const threadId = `T_HIST_B_${Date.now()}`;
    const thread = slackThread(threadId);
    (thread as { messages: AsyncIterable<Message> }).messages = (async function* history() {
      yield current;
      yield prior;
    })();

    await inboundHandler.handle(ctx.agentId, await slackConfig(), thread, current, AgentEventEnum.ON_MESSAGE);

    await assertWorkspaceBDoesNotActAsCustomerA(threadId, customerA);
    const conversation = must(
      await conversationRepository.findByPlatformThread(
        ctx.session.environment._id,
        ctx.session.organization._id,
        ctx.agentId,
        ctx.integrationId,
        threadId
      ),
      'workspace B conversation'
    );
    const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
    const seeded = must(
      activities.find((activity) => activity.content === prior.text),
      'seeded thread history'
    );
    expect(seeded.accessRefused, 'history from a user linked only in another workspace').to.equal(true);
    expect(seeded.senderId).to.not.equal(customerA.subscriberId);
  });

  it('does not bind another workspace subscriber when that user clicks an action here', async () => {
    const platformUserId = 'U_ACTION';
    const customerA = await linkCustomerA({
      platformUserId,
      connectionIdentifier: await connectionIdentifier(WORKSPACE_A),
    });
    const threadId = `T_ACTION_B_${Date.now()}`;

    await inboundHandler.handleAction(
      ctx.agentId,
      await slackConfig(),
      slackThread(threadId),
      { id: 'customer-action', value: 'open' },
      platformUserId,
      { team_id: WORKSPACE_B, user: { id: platformUserId } }
    );

    await assertWorkspaceBDoesNotActAsCustomerA(threadId, customerA);
    const conversation = must(
      await conversationRepository.findByPlatformThread(
        ctx.session.environment._id,
        ctx.session.organization._id,
        ctx.agentId,
        ctx.integrationId,
        threadId
      ),
      'action conversation'
    );
    expect(conversation.channels[0].workspace?.id).to.equal(WORKSPACE_B);
  });

  it('does not record a reaction in this workspace as a subscriber linked in another workspace', async () => {
    const platformUserId = 'U_REACT';
    const customerA = await linkCustomerA({
      platformUserId,
      connectionIdentifier: await connectionIdentifier(WORKSPACE_A),
    });
    const threadId = `T_REACT_B_${Date.now()}`;
    const conversation = await conversationRepository.create({
      identifier: `conv-${threadId}`,
      _agentId: ctx.agentId,
      participants: [{ type: 'agent' as const, id: ctx.agentId }],
      channels: [
        {
          platform: 'slack',
          _integrationId: ctx.integrationId,
          platformThreadId: threadId,
          workspace: { id: WORKSPACE_B },
        },
      ],
      status: ConversationStatusEnum.ACTIVE,
      title: 'Workspace B',
      metadata: {},
      _environmentId: ctx.session.environment._id,
      _organizationId: ctx.session.organization._id,
      lastActivityAt: new Date().toISOString(),
    });
    const reaction: InboundReactionEvent = {
      emoji: { name: 'thumbsup', toJSON: () => 'thumbsup', toString: () => 'thumbsup' } as EmojiValue,
      added: true,
      messageId: 'msg-reacted',
      thread: slackThread(threadId),
      user: { userId: platformUserId, fullName: 'Shared User', isBot: false },
      raw: { team_id: WORKSPACE_B },
    };

    await inboundHandler.handleReaction(ctx.agentId, await slackConfig(), reaction);

    await assertWorkspaceBDoesNotActAsCustomerA(threadId, customerA);
    const activities = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
    const stored = activities.find((activity) => activity.content === 'thumbsup');
    expect(stored?.senderId ?? `${AgentPlatformEnum.SLACK}:${platformUserId}`).to.not.equal(customerA.subscriberId);
  });

  it('does not reuse the first workspace subscriber when the same Slack user messages a second workspace', async () => {
    await enableManagedOpenAccess();
    const platformUserId = 'U_PROVISION';
    const threadA = `T_PROV_A_${Date.now()}`;
    const threadB = `T_PROV_B_${Date.now()}`;

    await inboundHandler.handle(
      ctx.agentId,
      await slackConfig(),
      slackThread(threadA),
      slackMessage(platformUserId, 'first seen in workspace A', WORKSPACE_A),
      AgentEventEnum.ON_MESSAGE
    );

    const endpoint = must(
      await channelEndpointRepository.findByPlatformIdentity({
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        integrationIdentifier: ctx.integrationIdentifier,
        type: ENDPOINT_TYPES.SLACK_USER,
        endpointField: 'userId',
        endpointValue: platformUserId,
      }),
      'endpoint provisioned from workspace A'
    );
    await subscriberRepository.update(
      {
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        subscriberId: endpoint.subscriberId,
      },
      {
        $set: {
          email: CUSTOMER_A_EMAIL,
          phone: CUSTOMER_A_PHONE,
          'data.customerProfile': CUSTOMER_A_PROFILE,
        },
      }
    );
    managedTurns.length = 0;
    bridgeCalls.length = 0;

    await inboundHandler.handle(
      ctx.agentId,
      await slackConfig(),
      slackThread(threadB),
      slackMessage(platformUserId, 'later in workspace B', WORKSPACE_B),
      AgentEventEnum.ON_MESSAGE
    );

    await assertWorkspaceBDoesNotActAsCustomerA(threadB, {
      subscriberId: endpoint.subscriberId,
      email: CUSTOMER_A_EMAIL,
      phone: CUSTOMER_A_PHONE,
    });
  });

  it('does not bind a Teams user linked in another tenant when that user messages this tenant', async () => {
    const teams = await createTeamsIntegration(ctx);
    const platformUserId = 'teams-user-oid';
    const customerA = await linkCustomerA({
      platformUserId,
      connectionIdentifier: await connectionIdentifier(TENANT_A, teams.integrationIdentifier),
      type: ENDPOINT_TYPES.MS_TEAMS_USER,
      integrationIdentifier: teams.integrationIdentifier,
      providerId: ChatProviderIdEnum.MsTeams,
      endpoint: { userId: platformUserId, tenantId: TENANT_A },
    });
    const threadId = `T_TEAMS_B_${Date.now()}`;
    const config = await configResolver.resolve(ctx.agentId, teams.integrationIdentifier);
    const message = {
      id: `msg-teams-${Date.now()}`,
      text: 'hello from tenant B',
      author: { userId: platformUserId, fullName: 'Teams User', isBot: false },
      isMention: true,
      metadata: { dateSent: new Date() },
      raw: { conversation: { tenantId: TENANT_B }, from: { aadObjectId: platformUserId } },
    } as Message;

    await inboundHandler.handle(ctx.agentId, config, slackThread(threadId), message, AgentEventEnum.ON_MESSAGE);

    const conversation = must(
      await new ConversationRepository().findByPlatformThread(
        ctx.session.environment._id,
        ctx.session.organization._id,
        ctx.agentId,
        teams.integrationId,
        threadId
      ),
      'tenant B conversation'
    );
    expect(conversation.channels[0].workspace?.id).to.equal(TENANT_B);
    const activities = await new ConversationActivityRepository().findByConversation(
      ctx.session.environment._id,
      conversation._id
    );
    expect(activities.some((activity) => activity.senderId === customerA.subscriberId)).to.equal(false);
    expect(conversation.participants.some((participant) => participant.id === customerA.subscriberId)).to.equal(false);
    for (const identity of boundIdentities()) {
      expect(identity?.subscriberId).to.not.equal(customerA.subscriberId);
      expect(identity?.email).to.not.equal(customerA.email);
      expect(identity?.phone).to.not.equal(customerA.phone);
    }
  });

  describe('signed Slack webhook', () => {
    let emulatorUrl: string;

    before(async () => {
      emulatorUrl = (await startSlackEmulator()).url;
    });

    afterEach(() => testServer.getService(ChatInstanceRegistry).onModuleDestroy());

    async function mentionFromWorkspaceA(deliveredTo: string): Promise<CustomerA> {
      await agentRepository.update(
        { _id: ctx.agentId, _environmentId: ctx.session.environment._id },
        { $set: { 'behavior.acknowledgeOnReceived': false } }
      );
      const channel = await findEmulatorChannel(emulatorUrl, 'incidents');
      const user = await findEmulatorUser(emulatorUrl, 'e2e@novu.test');
      const customerA = await linkCustomerA({
        platformUserId: user.id,
        connectionIdentifier: await connectionIdentifier(WORKSPACE_A),
      });
      const threadTs = `${Math.floor(Date.now() / 1000)}.000400`;
      const mention = buildSlackAppMention({ userId: user.id, channel: channel.id, threadTs });
      const body = JSON.stringify({
        ...mention,
        team_id: deliveredTo,
        authorizations: [{ team_id: deliveredTo }],
        event: { ...mention.event, team: WORKSPACE_A },
      });

      const res = await ctx.session.testAgent
        .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
        .set(signSlackRequest(ctx.signingSecret, Math.floor(Date.now() / 1000), body))
        .set('content-type', 'application/json')
        .send(body);
      expect(res.status).to.equal(200);

      const deadline = Date.now() + 15_000;
      while (bridgeCalls.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(bridgeCalls).to.have.length(1);

      return customerA;
    }

    it('goes by the workspace the event was delivered for, not the one the author belongs to', async () => {
      await mentionFromWorkspaceA(WORKSPACE_B);

      expect(bridgeCalls[0].subscriber).to.equal(null);
      const [conversation] = await conversationRepository.find(
        { _environmentId: ctx.session.environment._id, _organizationId: ctx.session.organization._id },
        '*'
      );
      expect(conversation.channels[0].workspace?.id).to.equal(WORKSPACE_B);
    });

    it('still binds the user in the workspace they were linked in', async () => {
      const customerA = await mentionFromWorkspaceA(WORKSPACE_A);

      expect(bridgeCalls[0].subscriber?.subscriberId).to.equal(customerA.subscriberId);
    });
  });

  describe('forwarded Slack platform events', () => {
    const savedFlag = process.env.IS_AGENT_PLATFORM_EVENTS_ENABLED;

    beforeEach(async () => {
      process.env.IS_AGENT_PLATFORM_EVENTS_ENABLED = 'true';
      await agentIntegrationRepository.update(
        {
          _agentId: ctx.agentId,
          _integrationId: ctx.integrationId,
          _environmentId: ctx.session.environment._id,
          _organizationId: ctx.session.organization._id,
        },
        { $set: { platformEvents: { forward: ['link_shared'] } } }
      );
    });

    afterEach(() => {
      if (savedFlag === undefined) {
        delete process.env.IS_AGENT_PLATFORM_EVENTS_ENABLED;
      } else {
        process.env.IS_AGENT_PLATFORM_EVENTS_ENABLED = savedFlag;
      }
    });

    async function deliverLinkShared(platformUserId: string, workspaceId: string) {
      const delivered: Array<{ subscriberId?: string | null }> = [];
      sinon.restore();
      sinon
        .stub(testServer.getService(BridgeExecutorService), 'deliverPlatformEvent')
        .callsFake(async (_config, event: { subscriberId?: string | null }) => {
          delivered.push(event);
        });
      const body = JSON.stringify({
        type: 'event_callback',
        token: 'deprecated-token',
        team_id: workspaceId,
        event_id: `Ev_${platformUserId}_${Date.now()}`,
        event: {
          type: 'link_shared',
          channel: 'C_SHARED',
          user: platformUserId,
          message_ts: '1.2',
          links: [{ domain: 'example.com', url: 'https://example.com/item' }],
        },
      });
      const timestamp = Math.floor(Date.now() / 1000);
      const headers = signSlackRequest(ctx.signingSecret, timestamp, body);
      const handled = await testServer.getService(PlatformEventIngress).tryHandle(await slackConfig(), {
        method: 'POST',
        protocol: 'https',
        originalUrl: '/v1/agents/webhook',
        headers: { ...headers, 'content-type': 'application/json' },
        get: (name: string) => (name.toLowerCase() === 'host' ? 'localhost' : undefined),
        body: JSON.parse(body),
        rawBody: Buffer.from(body),
      } as never);

      expect(handled, 'platform event should be accepted').to.equal(true);
      const deadline = Date.now() + 5_000;
      while (delivered.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      return delivered;
    }

    it('does not forward a subscriber linked under another workspace', async () => {
      const platformUserId = 'U_EVENT_LINKED';
      const customerA = await linkCustomerA({
        platformUserId,
        connectionIdentifier: await connectionIdentifier(WORKSPACE_A),
      });

      const delivered = await deliverLinkShared(platformUserId, WORKSPACE_B);

      expect(delivered, 'platform event delivery').to.not.be.empty;
      expect(delivered[0].subscriberId ?? null).to.not.equal(customerA.subscriberId);
    });
  });
});

async function createTeamsIntegration(ctx: AgentTestContext) {
  const integration = await integrationRepository.create({
    _environmentId: ctx.session.environment._id,
    _organizationId: ctx.session.organization._id,
    providerId: ChatProviderIdEnum.MsTeams,
    channel: ChannelTypeEnum.CHAT,
    credentials: encryptCredentials({ token: 'placeholder-teams-token' }),
    active: true,
    name: 'Teams Agent E2E',
    identifier: `teams-agent-e2e-${Date.now()}`,
    priority: 1,
    primary: false,
    deleted: false,
  });
  await agentIntegrationRepository.create({
    _agentId: ctx.agentId,
    _integrationId: integration._id,
    _environmentId: ctx.session.environment._id,
    _organizationId: ctx.session.organization._id,
  });
  await channelConnectionRepository.create({
    identifier: `conn-teams-a-${Date.now()}`,
    _environmentId: ctx.session.environment._id,
    _organizationId: ctx.session.organization._id,
    integrationIdentifier: integration.identifier,
    providerId: ChatProviderIdEnum.MsTeams,
    channel: ChannelTypeEnum.CHAT,
    contextKeys: [],
    workspace: { id: TENANT_A, name: 'Tenant A' },
    auth: { accessToken: 'placeholder-teams-token' },
  });
  await channelConnectionRepository.create({
    identifier: `conn-teams-b-${Date.now()}`,
    _environmentId: ctx.session.environment._id,
    _organizationId: ctx.session.organization._id,
    integrationIdentifier: integration.identifier,
    providerId: ChatProviderIdEnum.MsTeams,
    channel: ChannelTypeEnum.CHAT,
    contextKeys: [],
    workspace: { id: TENANT_B, name: 'Tenant B' },
    auth: { accessToken: 'placeholder-teams-token' },
  });

  return { integrationId: integration._id, integrationIdentifier: integration.identifier };
}
