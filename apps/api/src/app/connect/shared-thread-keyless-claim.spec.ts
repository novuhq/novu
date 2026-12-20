import {
  AgentIntegrationRepository,
  AgentMcpServerRepository,
  AgentRepository,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  ConversationActivityRepository,
  ConversationActivitySenderTypeEnum,
  ConversationActivityTypeEnum,
  ConversationRepository,
  ConversationStatusEnum,
  DalService,
  EnvironmentRepository,
  HumanContactRepository,
  HumanInteractionRepository,
  IntegrationRepository,
  McpConnectionRepository,
  SubscriberRepository,
} from '@novu/dal';
import {
  AgentReplyPolicyEnum,
  AgentSubscriberAccessEnum,
  ApiAuthSchemeEnum,
  ChannelTypeEnum,
  ChatProviderIdEnum,
  ENDPOINT_TYPES,
  EnvironmentTypeEnum,
  FeatureFlagsKeysEnum,
  MemberRoleEnum,
  PermissionsEnum,
  type UserSessionData,
} from '@novu/shared';
import { expect } from 'chai';
import Redis from 'ioredis';
import { Types } from 'mongoose';
import type { ResolvedAgentConfig } from '../agents/channels/agent-config-resolver.service';
import { AgentConversationService } from '../agents/conversation-runtime/conversation/agent-conversation.service';
import { ConversationActivityLedger } from '../agents/conversation-runtime/conversation/conversation-activity-ledger';
import { ConversationEventSequenceService } from '../agents/conversation-runtime/conversation/conversation-event-sequence.service';
import { OutboundGateway } from '../agents/conversation-runtime/egress/outbound.gateway';
import { OutboundDeliveryInfo } from '../agents/conversation-runtime/egress/outbound-delivery-info.service';
import { AgentInboundHandler } from '../agents/conversation-runtime/ingress/inbound-turn.handler';
import { AgentEventEnum } from '../agents/shared/enums/agent-event.enum';
import { AgentPlatformEnum } from '../agents/shared/enums/agent-platform.enum';
import { esmImport } from '../agents/shared/util/esm-import';
import { parsePositiveIntEnv } from '../keyless/keyless-abuse.constants';
import { KeylessAbuseGuardService } from '../keyless/keyless-abuse-guard.service';
import { ConnectController } from './connect.controller';
import { ConnectClaimTokenService } from './services/connect-claim-token.service';
import { ClaimKeylessConnect } from './usecases/claim-keyless-connect/claim-keyless-connect.usecase';

const MONGO_URL = 'mongodb://127.0.0.1:27017/novu-test';
const SHARED_CHANNEL = 'CSHARED';
const CHANNEL_MEMBER = 'U_CHANNEL_MEMBER';
const THREAD_TS = '1700000000.000001';
const STORED_BOT_CREDENTIAL = 'placeholder-stored-bot-credential';

type StopReason = 'ai-disabled' | 'reply-cap';

type ChannelDelivery = {
  method: 'chat.postMessage' | 'chat.postEphemeral';
  channel?: string;
  user?: string;
  payload: unknown;
};

/**
 * Cache surface `ConnectClaimTokenService` uses, backed by the same Redis
 * commands and the claim script the service sends.
 */
class RedisClaimCache {
  constructor(private readonly client: Redis) {}

  cacheEnabled(): boolean {
    return this.client.status === 'ready';
  }

  async set(key: string, value: string, options?: { ttl?: number }): Promise<string | null> {
    return this.client.set(key, value, 'EX', options?.ttl ?? 60);
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async del(key: string): Promise<number> {
    return this.client.del(key);
  }

  async setIfNotExist(key: string, value: string, options?: { ttl?: number }): Promise<string | null> {
    return this.client.set(key, value, 'EX', options?.ttl ?? 60, 'NX');
  }

  async eval<TData>(script: string, keys: string[], args: (string | number | Buffer)[]): Promise<TData> {
    return this.client.eval(script, keys.length, ...keys, ...(args as (string | number)[])) as Promise<TData>;
  }
}

function logger() {
  return {
    setContext: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
    trace: () => undefined,
  };
}

function claimCandidates(value: string): string[] {
  const found = new Set<string>();
  const trimmed = value.trim();

  if (trimmed.length > 0) {
    found.add(trimmed);
  }

  const tokenQuery = trimmed.match(/[?&]token=([^&\s]+)/g) ?? [];

  for (const match of tokenQuery) {
    const raw = match.slice(match.indexOf('=') + 1);

    try {
      found.add(decodeURIComponent(raw));
    } catch {
      found.add(raw);
    }
  }

  try {
    const url = new URL(trimmed);

    for (const param of url.searchParams.values()) {
      if (param.trim().length > 0) {
        found.add(param);
      }
    }
  } catch {
    // The posted string is not a URL. Query extraction above still applies.
  }

  return [...found];
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    out.push(value);

    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectStrings(item, out);
    }

    return;
  }

  if (!value || typeof value !== 'object') {
    return;
  }

  for (const item of Object.values(value)) {
    collectStrings(item, out);
  }
}

/**
 * Material a shared-channel member can read: a normal channel post, or an
 * ephemeral post aimed at the member who sent the message. A direct message
 * on another channel, or an ephemeral post to someone else, is not visible
 * to that member.
 */
function visibleToChannelMember(delivery: ChannelDelivery): boolean {
  if (delivery.channel !== SHARED_CHANNEL) {
    return false;
  }

  if (delivery.method === 'chat.postMessage') {
    return true;
  }

  return delivery.user === CHANNEL_MEMBER;
}

describe('keyless claim link posted on a shared chat thread', function () {
  this.timeout(30000);

  const environmentRepository = new EnvironmentRepository();
  const agentRepository = new AgentRepository();
  const agentIntegrationRepository = new AgentIntegrationRepository();
  const integrationRepository = new IntegrationRepository();
  const channelConnectionRepository = new ChannelConnectionRepository();
  const channelEndpointRepository = new ChannelEndpointRepository();
  const conversationRepository = new ConversationRepository();
  const conversationActivityRepository = new ConversationActivityRepository();
  const subscriberRepository = new SubscriberRepository();
  const humanContactRepository = new HumanContactRepository();
  const agentMcpServerRepository = new AgentMcpServerRepository();
  const mcpConnectionRepository = new McpConnectionRepository();
  const humanInteractionRepository = new HumanInteractionRepository();

  let redis: Redis;
  let cache: RedisClaimCache;
  let dal: DalService;
  let SlackAdapter: new (
    config?: Record<string, unknown>
  ) => {
    _client?: { chat: Record<string, unknown> };
  };
  let ThreadImpl: new (config: Record<string, unknown>) => unknown;
  const originalKeylessOrganizationId = process.env.KEYLESS_ORGANIZATION_ID;

  before(async () => {
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('Refusing to run without NODE_ENV=test');
    }

    dal = new DalService();
    await dal.connect(MONGO_URL);

    if (!dal.connection.name.toLowerCase().includes('test')) {
      throw new Error(`Refusing to use Mongo database "${dal.connection.name}"`);
    }

    redis = new Redis({ host: '127.0.0.1', port: 6379, db: 15, maxRetriesPerRequest: 1 });
    await redis.ping();
    cache = new RedisClaimCache(redis);

    const slack = await esmImport('@chat-adapter/slack');
    const chat = await esmImport('chat');
    SlackAdapter = slack.SlackAdapter;
    ThreadImpl = chat.ThreadImpl;
  });

  after(async () => {
    if (originalKeylessOrganizationId === undefined) {
      delete process.env.KEYLESS_ORGANIZATION_ID;
    } else {
      process.env.KEYLESS_ORGANIZATION_ID = originalKeylessOrganizationId;
    }

    await redis?.quit();
    await dal?.disconnect();
  });

  async function seed(stop: StopReason) {
    const keylessOrgId = new Types.ObjectId().toString();
    const attackerOrgId = new Types.ObjectId().toString();
    const attackerUserId = new Types.ObjectId().toString();
    const suffix = keylessOrgId.slice(-6);
    const threadId = `slack:${SHARED_CHANNEL}:${THREAD_TS}`;

    const keylessEnvironment = await environmentRepository.create({
      name: `Keyless ${suffix}`,
      identifier: `keyless-${suffix}`,
      _organizationId: keylessOrgId,
      type: EnvironmentTypeEnum.DEV,
      apiKeys: [],
    });
    const attackerEnvironment = await environmentRepository.create({
      name: `Attacker dev ${suffix}`,
      identifier: `attacker-${suffix}`,
      _organizationId: attackerOrgId,
      type: EnvironmentTypeEnum.DEV,
      _parentId: null,
      apiKeys: [],
    });

    const agent = await agentRepository.create({
      name: 'Shared thread agent',
      identifier: `shared-thread-agent-${suffix}`,
      _organizationId: keylessOrgId,
      _environmentId: keylessEnvironment._id,
      behavior: { subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED },
    });
    const integration = await integrationRepository.create({
      _environmentId: keylessEnvironment._id,
      _organizationId: keylessOrgId,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      credentials: { token: STORED_BOT_CREDENTIAL },
      active: true,
      name: 'Slack connect',
      identifier: `slack-connect-${suffix}`,
      priority: 1,
      primary: false,
      deleted: false,
    });

    await agentIntegrationRepository.create({
      _agentId: agent._id,
      _integrationId: integration._id,
      _environmentId: keylessEnvironment._id,
      _organizationId: keylessOrgId,
    });
    await channelConnectionRepository.create({
      identifier: `conn-${suffix}`,
      _environmentId: keylessEnvironment._id,
      _organizationId: keylessOrgId,
      integrationIdentifier: integration.identifier,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      contextKeys: [],
      workspace: { id: 'T_WORKSPACE', name: 'Shared workspace' },
      auth: { accessToken: STORED_BOT_CREDENTIAL },
    });
    await channelEndpointRepository.create({
      identifier: `endpoint-${suffix}`,
      _environmentId: keylessEnvironment._id,
      _organizationId: keylessOrgId,
      integrationIdentifier: integration.identifier,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      subscriberId: 'demo-subscriber',
      contextKeys: [],
      type: ENDPOINT_TYPES.SLACK_CHANNEL,
      endpoint: { channelId: SHARED_CHANNEL },
    });
    await subscriberRepository.create({
      _environmentId: keylessEnvironment._id,
      _organizationId: keylessOrgId,
      subscriberId: 'demo-subscriber',
      firstName: 'Demo',
    });
    await humanContactRepository.create({
      _environmentId: keylessEnvironment._id,
      _organizationId: keylessOrgId,
      _agentId: agent._id,
      subscriberId: 'demo-subscriber',
      isOperator: false,
    });

    const conversation = await conversationRepository.create({
      identifier: `conv-${suffix}`,
      _agentId: agent._id,
      _environmentId: keylessEnvironment._id,
      _organizationId: keylessOrgId,
      participants: [],
      channels: [
        {
          platform: AgentPlatformEnum.SLACK,
          _integrationId: integration._id,
          platformThreadId: threadId,
        },
      ],
      status: ConversationStatusEnum.ACTIVE,
      title: 'Shared channel',
      isDirectMessage: false,
    });

    if (stop === 'reply-cap') {
      const replies = parsePositiveIntEnv(process.env.KEYLESS_DEMO_REPLY_CAP, 3);

      for (let index = 0; index < replies; index += 1) {
        await conversationActivityRepository.create({
          identifier: `agent-reply-${suffix}-${index}`,
          _conversationId: conversation._id,
          _environmentId: keylessEnvironment._id,
          _organizationId: keylessOrgId,
          type: ConversationActivityTypeEnum.MESSAGE,
          content: 'demo reply',
          platform: AgentPlatformEnum.SLACK,
          _integrationId: integration._id,
          platformThreadId: threadId,
          senderType: ConversationActivitySenderTypeEnum.AGENT,
          senderId: agent.identifier,
        });
      }
    }

    return {
      keylessOrgId,
      keylessEnvironmentId: keylessEnvironment._id,
      attackerOrgId,
      attackerUserId,
      attackerEnvironmentId: attackerEnvironment._id,
      agentId: agent._id,
      integrationId: integration._id,
      conversationId: conversation._id,
      threadId,
    };
  }

  async function cleanup(orgIds: string[]) {
    const scope = { _organizationId: { $in: orgIds } };

    await conversationActivityRepository.delete(scope as never);
    await conversationRepository.delete(scope as never);
    await humanContactRepository.delete(scope as never);
    await humanInteractionRepository.delete(scope as never);
    await subscriberRepository.delete(scope as never);
    await channelEndpointRepository.delete(scope as never);
    await channelConnectionRepository.delete(scope as never);
    await agentIntegrationRepository.delete(scope as never);
    await agentMcpServerRepository.delete(scope as never);
    await mcpConnectionRepository.delete(scope as never);
    await integrationRepository.delete(scope as never);
    await agentRepository.delete(scope as never);
    await environmentRepository.delete(scope as never);
  }

  function sharedThread(adapter: InstanceType<typeof SlackAdapter>) {
    return new ThreadImpl({
      id: `slack:${SHARED_CHANNEL}:${THREAD_TS}`,
      channelId: `slack:${SHARED_CHANNEL}`,
      isDM: false,
      adapter,
      stateAdapter: {
        subscribe: async () => undefined,
        unsubscribe: async () => undefined,
        isSubscribed: async () => false,
      } as never,
    });
  }

  function recordingAdapter(): { adapter: InstanceType<typeof SlackAdapter>; deliveries: ChannelDelivery[] } {
    const deliveries: ChannelDelivery[] = [];
    const adapter = new SlackAdapter({
      signingSecret: 'placeholder-signing-secret',
      botToken: 'placeholder-delivery-token',
      botUserId: 'UBOTPLACEHOLDER',
    });
    const client = (adapter as unknown as { _client: { chat: Record<string, unknown> } })._client;

    client.chat.postMessage = async (args: { channel?: string }) => {
      deliveries.push({ method: 'chat.postMessage', channel: args.channel, payload: args });

      return { ok: true, ts: '1700000000.000200' };
    };
    client.chat.postEphemeral = async (args: { channel?: string; user?: string }) => {
      deliveries.push({
        method: 'chat.postEphemeral',
        channel: args.channel,
        user: args.user,
        payload: args,
      });

      return { ok: true, message_ts: '1700000000.000300' };
    };

    return { adapter, deliveries };
  }

  function buildHandler(aiEnabled: boolean) {
    const log = logger();
    const flags = {
      getFlag: async ({ key, defaultValue }: { key: string; defaultValue?: boolean }) => {
        if (key === FeatureFlagsKeysEnum.IS_KEYLESS_AGENT_AI_ENABLED) {
          return aiEnabled;
        }

        return defaultValue ?? true;
      },
    };
    const sequence = new ConversationEventSequenceService(conversationRepository, conversationActivityRepository);
    const ledger = new ConversationActivityLedger(
      conversationActivityRepository,
      sequence,
      { emitPersistedClientEvent: async () => undefined } as never,
      conversationRepository,
      log as never
    );
    const conversationService = new AgentConversationService(conversationRepository, ledger, log as never);
    const claimTokens = new ConnectClaimTokenService(cache as never, log as never);
    const outbound = new OutboundGateway(
      {} as never,
      conversationService,
      {} as never,
      {} as never,
      {} as never,
      new OutboundDeliveryInfo(),
      log as never
    );
    const guard = new KeylessAbuseGuardService(cache as never, flags as never, agentRepository);
    const handler = new AgentInboundHandler(
      log as never,
      { resolveSubscriber: async () => ({ outcome: 'not_found' }) } as never,
      conversationService,
      { resolve: () => ({ dispatch: async () => undefined }) } as never,
      {} as never,
      outbound,
      agentRepository,
      agentIntegrationRepository,
      subscriberRepository,
      { track: () => undefined } as never,
      { storeInbound: async () => [] } as never,
      {} as never,
      channelEndpointRepository,
      {} as never,
      claimTokens,
      guard,
      { maybeBlock: async () => false, maybeBlockConversation: async () => false } as never,
      {} as never,
      { resolve: async () => ({ context: null }) } as never,
      { tryHandleAsApprovalReply: async () => false, tryHandleAsApprovalReaction: async () => false } as never,
      { resolve: async () => null, resolveForTurn: async () => null } as never,
      { hasPendingAsk: async () => false } as never,
      {} as never,
      {} as never,
      {} as never,
      { tryConsume: async (_agentId, _config, _thread, message) => message } as never,
      { release: async () => undefined } as never,
      flags as never
    );
    const claim = new ClaimKeylessConnect(
      claimTokens,
      environmentRepository,
      agentRepository,
      agentIntegrationRepository,
      integrationRepository,
      channelConnectionRepository,
      channelEndpointRepository,
      conversationRepository,
      conversationActivityRepository,
      subscriberRepository,
      agentMcpServerRepository,
      mcpConnectionRepository,
      humanInteractionRepository,
      humanContactRepository,
      log as never
    );

    return { handler, controller: new ConnectController(claim) };
  }

  async function strangerClaims(
    controller: ConnectController,
    session: UserSessionData,
    deliveries: ChannelDelivery[]
  ) {
    const visible = deliveries.filter(visibleToChannelMember);
    const strings: string[] = [];

    for (const delivery of visible) {
      collectStrings(delivery.payload, strings);
    }

    const candidates = [...new Set(strings.flatMap(claimCandidates))];
    const outcomes: Array<'rejected' | 'accepted'> = [];

    for (const token of candidates) {
      try {
        await controller.claim(session, { token });
        outcomes.push('accepted');
      } catch {
        outcomes.push('rejected');
      }
    }

    return { candidates, outcomes, visibleCount: visible.length };
  }

  async function expectSetupStayed(ids: {
    keylessEnvironmentId: string;
    keylessOrgId: string;
    attackerEnvironmentId: string;
    attackerOrgId: string;
    integrationId: string;
    agentId: string;
    conversationId: string;
  }) {
    const keyless = { _environmentId: ids.keylessEnvironmentId, _organizationId: ids.keylessOrgId };
    const attacker = { _environmentId: ids.attackerEnvironmentId, _organizationId: ids.attackerOrgId };

    const integration = await integrationRepository.findOne({ _id: ids.integrationId, ...keyless });
    const stolenIntegration = await integrationRepository.findOne({ _id: ids.integrationId, ...attacker });
    const connection = await channelConnectionRepository.findOne(keyless);
    const stolenConnection = await channelConnectionRepository.findOne(attacker);
    const agent = await agentRepository.findOne({ _id: ids.agentId, ...keyless }, '*');
    const stolenAgent = await agentRepository.findOne({ _id: ids.agentId, ...attacker }, '*');
    const conversation = await conversationRepository.findOne({ _id: ids.conversationId, ...keyless }, '*');
    const stolenConversation = await conversationRepository.findOne({ _id: ids.conversationId, ...attacker }, '*');
    const contact = await humanContactRepository.findOne(keyless, '*');
    const stolenContact = await humanContactRepository.findOne(attacker, '*');
    const subscriber = await subscriberRepository.findOne({ ...keyless, subscriberId: 'demo-subscriber' });
    const stolenSubscriber = await subscriberRepository.findOne({ ...attacker, subscriberId: 'demo-subscriber' });
    const endpoint = await channelEndpointRepository.findOne(keyless);
    const stolenEndpoint = await channelEndpointRepository.findOne(attacker);

    expect(stolenIntegration?.credentials?.token, 'other account integration credential').to.equal(undefined);
    expect(integration?.credentials?.token, 'keyless integration credential').to.equal(STORED_BOT_CREDENTIAL);
    expect(stolenConnection?.auth?.accessToken, 'other account channel connection credential').to.equal(undefined);
    expect(connection?.auth?.accessToken, 'keyless channel connection credential').to.equal(STORED_BOT_CREDENTIAL);
    expect(agent, 'agent').to.not.equal(null);
    expect(stolenAgent, 'agent in the other account').to.equal(null);
    expect(conversation, 'conversation').to.not.equal(null);
    expect(stolenConversation, 'conversation in the other account').to.equal(null);
    expect(contact, 'contact').to.not.equal(null);
    expect(stolenContact, 'contact in the other account').to.equal(null);
    expect(subscriber, 'subscriber').to.not.equal(null);
    expect(stolenSubscriber, 'subscriber in the other account').to.equal(null);
    expect(endpoint, 'channel endpoint').to.not.equal(null);
    expect(stolenEndpoint, 'channel endpoint in the other account').to.equal(null);
  }

  async function run(stop: StopReason) {
    const ids = await seed(stop);

    try {
      process.env.KEYLESS_ORGANIZATION_ID = ids.keylessOrgId;
      const { adapter, deliveries } = recordingAdapter();
      const { handler, controller } = buildHandler(stop !== 'ai-disabled');
      const config = {
        environmentId: ids.keylessEnvironmentId,
        organizationId: ids.keylessOrgId,
        platform: AgentPlatformEnum.SLACK,
        integrationIdentifier: `slack-connect-${ids.keylessOrgId.slice(-6)}`,
        integrationId: ids.integrationId,
        agentId: ids.agentId,
        agentIdentifier: `shared-thread-agent-${ids.keylessOrgId.slice(-6)}`,
        isKeyless: true,
        isManaged: false,
        isHumanRelay: false,
        replyPolicy: AgentReplyPolicyEnum.AUTO_REPLY,
      } as ResolvedAgentConfig;

      await handler.handle(
        ids.agentId,
        config,
        sharedThread(adapter) as never,
        {
          id: THREAD_TS,
          threadId: ids.threadId,
          text: 'hello from the shared channel',
          isMention: true,
          author: {
            userId: CHANNEL_MEMBER,
            fullName: 'Channel Member',
            userName: 'member',
            isBot: false,
          },
          raw: {
            type: 'message',
            channel: SHARED_CHANNEL,
            channel_type: 'channel',
            ts: THREAD_TS,
            user: CHANNEL_MEMBER,
          },
          attachments: [],
        } as never,
        AgentEventEnum.ON_MESSAGE
      );

      const session: UserSessionData = {
        _id: ids.attackerUserId,
        organizationId: ids.attackerOrgId,
        environmentId: ids.attackerEnvironmentId,
        roles: [MemberRoleEnum.ADMIN],
        permissions: [PermissionsEnum.ENVIRONMENT_WRITE],
        scheme: ApiAuthSchemeEnum.BEARER,
      };
      const claim = await strangerClaims(controller, session, deliveries);

      await expectSetupStayed(ids);
      expect(claim.outcomes, 'claims accepted from the shared thread').to.not.include('accepted');
    } finally {
      await cleanup([ids.keylessOrgId, ids.attackerOrgId]);
    }
  }

  it('does not let another account take the bot credential when keyless replies are disabled', async () => {
    await run('ai-disabled');
  });

  it('does not let another account take the bot credential when the demo reply cap is reached', async () => {
    await run('reply-cap');
  });
});
