import { ConversationActivitySenderTypeEnum } from '@novu/dal';
import {
  AGENT_PLATFORM_PROVISION_SOURCE,
  AGENT_PROVISION_DATA_KEYS,
  AGENT_REPLY_METADATA_KEYS,
  AgentReplyPolicyEnum,
  AgentSubscriberAccessEnum,
  buildDashboardWebChatSubscriberId,
  HumanInteractionKindEnum,
  HumanInteractionStatusEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { HumanConversationInboundInterceptor } from '../../human-relay/human-conversation-inbound.interceptor';
import { ManagedRuntime } from '../../managed-runtime/managed.runtime';
import { AgentEventEnum } from '../../shared/enums/agent-event.enum';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import {
  UNRESOLVED_SUBSCRIBER_ACCESS_REPLY,
  UNRESOLVED_SUBSCRIBER_TRANSIENT_REPLY,
} from '../../shared/util/agent-inbound-replies';
import { BridgeRuntime } from '../runtime/bridge.runtime';
import { NoBridgeUrlError } from '../runtime/bridge-executor.service';
import { AgentInboundHandler } from './inbound-turn.handler';

describe('AgentInboundHandler', () => {
  const config = {
    environmentId: 'env1',
    organizationId: 'org1',
    platform: 'slack',
    integrationIdentifier: 'slack-main',
    integrationId: 'integration1',
    agentIdentifier: 'support-agent',
    acknowledgeOnReceived: false,
    // Default happy-path bridge tests use open access so unresolved senders still dispatch.
    subscriberAccess: AgentSubscriberAccessEnum.OPEN,
  };

  const conversation = {
    _id: 'conversation1',
    channels: [{ platformThreadId: 'thread1', platform: 'slack', _integrationId: 'integration1' }],
    participants: [{ type: 'subscriber', id: 'sub1' }],
  };

  afterEach(() => {
    delete (conversation as { _notificationId?: string })._notificationId;
    delete (conversation as { metadata?: unknown }).metadata;
    // The handler records the first platform message id on the shared fixture's primary channel.
    delete (conversation.channels[0] as { firstPlatformMessageId?: string }).firstPlatformMessageId;
  });

  function makeLogger() {
    return {
      warn: sinon.stub(),
      error: sinon.stub(),
      debug: sinon.stub(),
      info: sinon.stub(),
      setContext: sinon.stub(),
    };
  }

  function makeOriginSnapshot(
    overrides: {
      body?: string;
      platformMessageId?: string;
      payload?: Record<string, unknown>;
      source?: 'hydrated' | 'existing';
    } = {}
  ) {
    return {
      data: {
        notificationId: 'notif1',
        workflowIdentifier: 'order-alerts',
        messageId: 'msg1',
        platformMessageId: overrides.platformMessageId ?? '1777837477.371619',
        sentAt: '2026-01-01T00:00:00.000Z',
        body: overrides.body ?? 'Order alerts',
        payload: overrides.payload ?? {},
      },
      source: overrides.source ?? ('hydrated' as const),
    };
  }

  function makeResolvedSubscriberOverrides(subscriberId = 'sub1', internalSubscriberId = 'subscriber-mongo-1') {
    return {
      subscriberResolve: sinon.stub().resolves(subscriberId),
      subscriberResolveOrProvision: sinon.stub().resolves({ outcome: 'resolved', subscriberId }),
      subscriberFindById: sinon.stub().resolves({ _id: internalSubscriberId, subscriberId }),
    };
  }

  function makeHandler(
    overrides: {
      history?: any[];
      storedAttachments?: any[];
      bridgeError?: Error;
      linkTelegramExecute?: sinon.SinonStub;
      startCodeConsume?: sinon.SinonStub;
      findTelegramEndpointByIdentity?: sinon.SinonStub;
      agentFindOne?: sinon.SinonStub;
      subscriberFindById?: sinon.SinonStub;
      subscriberResolve?: sinon.SinonStub;
      subscriberResolveOrProvision?: sinon.SinonStub;
    } = {}
  ) {
    const logger = makeLogger();
    // Legacy overrides stub the resolver with `subscriberId | null` (or a rejection);
    // adapt them to the discriminated `SubscriberResolution` contract.
    const legacySubscriberResolve = overrides.subscriberResolve;
    const toResolution = async (...args: unknown[]) => {
      const subscriberId = await legacySubscriberResolve?.(...args);

      return subscriberId ? { outcome: 'resolved', subscriberId } : { outcome: 'not_found' };
    };
    const subscriberResolver = {
      resolveSubscriber: legacySubscriberResolve
        ? sinon.stub().callsFake(toResolution)
        : sinon.stub().resolves({ outcome: 'not_found' }),
      resolveOrProvision:
        overrides.subscriberResolveOrProvision ??
        (legacySubscriberResolve
          ? sinon.stub().callsFake(toResolution)
          : sinon.stub().resolves({
              outcome: 'resolved',
              subscriberId: `sub_${Math.random().toString(36).slice(2, 14)}`,
            })),
    };
    const conversationService = {
      createOrGetConversation: sinon.stub().resolves(conversation),
      getPrimaryChannel: sinon.stub().callsFake((conv) => conv.channels[0]),
      importInboundMessages: sinon.stub().callsFake(({ messages }) => Promise.resolve(messages)),
      persistInboundMessage: sinon.stub().resolves({ _id: 'activity1' }),
      updateInboundMessage: sinon.stub().resolves({ _id: 'activity1', content: 'updated' }),
      deleteInboundMessage: sinon.stub().resolves({ _id: 'activity1', content: 'gone' }),
      persistInboundReaction: sinon.stub().resolves({ _id: 'reaction-activity1' }),
      persistAgentMessage: sinon.stub().resolves({ activity: { _id: 'agent-activity1' }, created: true }),
      persistWorkflowOriginHydration: sinon.stub().resolves(undefined),
      setFirstPlatformMessageId: sinon.stub().resolves(undefined),
      findByPlatformThread: sinon.stub().resolves(conversation),
      countOtherAgentsOnPlatformThread: sinon.stub().resolves(0),
      getHistory: sinon.stub().resolves(overrides.history ?? []),
      updateMetadata: sinon.stub().resolves(undefined),
      persistToolApprovalDecision: sinon.stub().resolves({ _id: 'decision-1' }),
      persistInboundActionAccept: sinon.stub().resolves(undefined),
      findSourceActivity: sinon
        .stub()
        .callsFake(
          async (_environmentId: string, _conversationId: string, platformMessageId: string) =>
            (overrides.history ?? []).find((activity: any) => activity?.platformMessageId === platformMessageId) ?? null
        ),
      resolveCurrentMessage: sinon
        .stub()
        .callsFake(
          async (_environmentId: string, _conversationId: string, platformMessageId: string) =>
            (overrides.history ?? []).find((activity: any) => activity?.platformMessageId === platformMessageId) ?? null
        ),
      countAgentMessages: sinon.stub().resolves(0),
    };
    const bridgeExecutor = {
      execute: overrides.bridgeError ? sinon.stub().rejects(overrides.bridgeError) : sinon.stub().resolves(undefined),
    };
    const subscriberRepository = {
      findBySubscriberId: overrides.subscriberFindById ?? sinon.stub(),
    };
    const managedAgentService = {
      dispatch: sinon.stub().resolves({ status: 'active' }),
    };
    const confirmToolApproval = {
      execute: sinon.stub().resolves(undefined),
    };
    const inboundDispatcher = {
      registerInboundCallbacks: sinon.stub(),
    };
    const agentRepository = {
      findOne: overrides.agentFindOne ?? sinon.stub().resolves(null),
    };
    const agentIntegrationRepository = {
      updateOne: sinon.stub().resolves({ matched: 1, modified: 0 }),
    };
    const environmentRepository = {
      findOne: sinon.stub().resolves(null),
    };
    const outboundGateway = {
      replyOnThread: sinon.stub().callsFake(async (thread: { post: sinon.SinonStub }, msg: { markdown?: string }) => {
        const result = await thread.post(msg.markdown ?? msg);

        return { messageId: result.id, platformThreadId: result.threadId };
      }),
      replyOnThreadWithCard: sinon.stub().resolves({ messageId: 'card-1', platformThreadId: 'email:thread1:' }),
    };
    const inboundAck = {
      showWorkingSignal: sinon.stub().resolves(undefined),
      showQueuedSignal: sinon.stub().resolves(undefined),
    };
    const expireSupersededApprovals = {
      expireOnNewMessage: sinon.stub().resolves(undefined),
    };
    const bridgeRuntime = new BridgeRuntime(
      bridgeExecutor as any,
      outboundGateway as any,
      conversationService as any,
      environmentRepository as any,
      expireSupersededApprovals as any,
      { readerFor: () => undefined } as any,
      logger as any
    );
    const managedRuntime = new ManagedRuntime(
      managedAgentService as any,
      confirmToolApproval as any,
      outboundGateway as any,
      conversationService as any,
      inboundAck as any,
      logger as any
    );
    const humanRelayRuntime = {
      dispatch: sinon.stub().resolves(undefined),
    };
    const runtimeResolver = {
      resolve: (agent: { runtime?: string; managedRuntime?: unknown } | null) => {
        if (agent?.runtime === 'human_relay') {
          return humanRelayRuntime;
        }

        if (agent?.runtime === 'managed' && agent.managedRuntime) {
          return managedRuntime;
        }

        return bridgeRuntime;
      },
    };
    const analyticsService = {
      track: sinon.stub(),
    };
    const attachmentStorage = {
      storeInbound: sinon.stub().resolves(overrides.storedAttachments ?? []),
    };
    const linkTelegramChatToSubscriber = {
      execute:
        overrides.linkTelegramExecute ??
        sinon.stub().resolves({
          created: true,
          subscriberId: 'sub-1',
          linkScope: { mode: 'agent', agentIdentifier: 'support-agent' },
        }),
    };
    const startCodeService = {
      consumeIfMatches: overrides.startCodeConsume ?? sinon.stub().resolves({ status: 'missing' }),
    };
    const channelEndpointRepository = {
      findByPlatformIdentity: overrides.findTelegramEndpointByIdentity ?? sinon.stub().resolves(null),
    };
    const connectClaimTokenService = {
      issue: sinon.stub().resolves({ token: 'claim-token', expiresAt: new Date().toISOString() }),
      issueOrGetForEnvironment: sinon.stub().resolves({ token: 'claim-token', expiresAt: new Date().toISOString() }),
      isSignupCtaPosted: sinon.stub().resolves(false),
      tryMarkSignupCtaPosted: sinon.stub().resolves(true),
      releaseSignupCtaPosted: sinon.stub().resolves(),
    };
    const keylessAbuseGuard = {
      isKeylessAgentAiEnabled: sinon.stub().resolves(true),
      assertKeylessAiEnabled: sinon.stub().resolves(),
      assertManagedAgentCap: sinon.stub().resolves(),
    };
    const planLimitGate = {
      maybeBlock: sinon.stub().resolves(false),
      maybeBlockConversation: sinon.stub().resolves(false),
    };
    const connectionContextResolver = {
      resolve: sinon.stub().resolves({ context: null }),
    };
    const replyApprovalInterceptor = {
      tryHandleAsApprovalReply: sinon.stub().resolves(false),
      tryHandleAsApprovalReaction: sinon.stub().resolves(false),
    };
    const workflowOriginService = {
      resolve: sinon.stub().resolves(null),
      resolveForTurn: sinon.stub().resolves(null),
    };
    const agentConfigResolver = {
      resolveSlackInstallation: sinon.stub().resolves({ token: 'xoxb-test', botUserId: 'UBOT' }),
    };
    const humanInteractionInbound = {
      tryHandleAction: sinon.stub().resolves({ outcome: 'ignored' }),
      tryHandleMessage: sinon.stub().resolves({ outcome: 'ignored' }),
      hasPendingConversationAsk: sinon.stub().resolves(false),
    };
    const humanConversationInbound = new HumanConversationInboundInterceptor(humanInteractionInbound as any);
    const keylessEmailGate = {
      isBlocked: sinon.stub().returns(false),
      assertAllowed: sinon.stub().resolves(),
      resolveOperatorClaimCard: sinon.stub().resolves(undefined),
    };
    const contactHandles = { refresh: sinon.stub().resolves() };
    const whatsAppBindInbound = {
      tryConsume: sinon.stub().callsFake(async (_agentId, _config, _thread, message) => message),
    };
    const featureFlagsService = {
      getFlag: sinon.stub().resolves(true),
    };
    const platformEventIngress = {
      forwardsMessages: sinon.stub().returns(true),
      forwardMessages: sinon.stub().resolves(),
    };
    const handler = new AgentInboundHandler(
      logger as any,
      subscriberResolver as any,
      conversationService as any,
      runtimeResolver as any,
      inboundDispatcher as any,
      outboundGateway as any,
      agentRepository as any,
      agentIntegrationRepository as any,
      subscriberRepository as any,
      analyticsService as any,
      attachmentStorage as any,
      startCodeService as any,
      channelEndpointRepository as any,
      linkTelegramChatToSubscriber as any,
      connectClaimTokenService as any,
      keylessAbuseGuard as any,
      planLimitGate as any,
      inboundAck as any,
      connectionContextResolver as any,
      replyApprovalInterceptor as any,
      workflowOriginService as any,
      humanConversationInbound,
      agentConfigResolver as any,
      keylessEmailGate as any,
      contactHandles as any,
      whatsAppBindInbound as any,
      { release: sinon.stub().resolves() } as any,
      featureFlagsService as any,
      platformEventIngress as any
    );

    return {
      handler,
      logger,
      connectionContextResolver,
      inboundDispatcher,
      platformEventIngress,
      replyApprovalInterceptor,
      featureFlagsService,
      humanInteractionInbound,
      humanRelayRuntime,
      attachmentStorage,
      bridgeExecutor,
      conversationService,
      workflowOriginService,
      agentConfigResolver,
      linkTelegramChatToSubscriber,
      subscriberResolver,
      startCodeService,
      channelEndpointRepository,
      managedAgentService,
      agentRepository,
      agentIntegrationRepository,
      subscriberRepository,
      outboundGateway,
      inboundAck,
      planLimitGate,
      connectClaimTokenService,
      keylessEmailGate,
      contactHandles,
      whatsAppBindInbound,
    };
  }

  function makeSlackDmThread() {
    return {
      id: 'slack:D123:',
      channelId: 'slack:D123',
      isDM: true,
      toJSON: () => ({
        id: 'slack:D123:',
        channelId: 'slack:D123',
        isDM: true,
        currentMessage: {
          id: '1777837477.371619',
          threadId: 'slack:D123:',
        },
      }),
      startTyping: sinon.stub().resolves(undefined),
      post: sinon.stub().resolves({ id: '1777837479.427739', threadId: 'slack:D123:1777837477.371619' }),
      unsubscribe: sinon.stub().resolves(undefined),
    };
  }

  function makeSlackDmMessage() {
    return {
      id: '1777837477.371619',
      threadId: 'slack:D123:',
      text: 'hello',
      author: {
        userId: 'user1',
        fullName: 'User One',
        userName: 'userone',
        isBot: false,
      },
      raw: {
        type: 'message',
        channel_type: 'im',
        ts: '1777837477.371619',
      },
      attachments: [],
    };
  }

  function makeEmailDmThread() {
    return {
      id: 'email:thread1:',
      channelId: 'email:thread1',
      isDM: true,
      toJSON: () => ({ id: 'email:thread1:', channelId: 'email:thread1', isDM: true }),
      startTyping: sinon.stub().resolves(undefined),
      post: sinon.stub().resolves({ id: 'email-reply-1', threadId: 'email:thread1:' }),
    };
  }

  function makeEmailDmMessage(
    senderEmail: string,
    auth: {
      dkim?: string;
      spf?: string;
      dkimDomains?: string[];
      spfDomain?: string | null;
      withoutDomains?: boolean;
    } = {}
  ) {
    // Default to a DKIM/SPF-verified sender, both checks passing for the
    // sender's own domain, so existing cases model a legitimate (non-spoofed)
    // email; pass `{ dkim: 'failed' }` / `{ spf: 'failed' }` to simulate a
    // spoofed `From`, `dkimDomains` / `spfDomain` for the domains the checks
    // passed for, and `withoutDomains` for a payload that predates them.
    const senderDomain = senderEmail.slice(senderEmail.lastIndexOf('@') + 1);
    const {
      dkim = 'pass',
      spf = 'pass',
      dkimDomains = [senderDomain],
      spfDomain = senderDomain,
      withoutDomains = false,
    } = auth;

    return {
      id: 'email-msg-1',
      threadId: 'email:thread1:',
      text: 'hello',
      author: {
        userId: senderEmail,
        fullName: 'Unknown Sender',
        userName: senderEmail,
        isBot: false,
      },
      raw: withoutDomains ? { dkim, spf } : { dkim, spf, dkimDomains, spfDomain },
      attachments: [],
    };
  }

  function makeWhatsAppDmThread() {
    return {
      id: 'whatsapp:15551234567',
      channelId: 'whatsapp:15551234567',
      isDM: true,
      toJSON: () => ({ id: 'whatsapp:15551234567', channelId: 'whatsapp:15551234567', isDM: true }),
      startTyping: sinon.stub().resolves(undefined),
      post: sinon.stub().resolves({ id: 'whatsapp-reply-1', threadId: 'whatsapp:15551234567' }),
    };
  }

  function makeWhatsAppDmMessage(senderPhone: string) {
    return {
      id: 'whatsapp-msg-1',
      threadId: 'whatsapp:15551234567',
      text: 'hello',
      author: {
        userId: senderPhone,
        fullName: 'WhatsApp Sender',
        userName: senderPhone,
        isBot: false,
      },
      raw: {},
      attachments: [],
    };
  }

  function makeManagedAgentStub() {
    return {
      _id: 'agent1',
      runtime: 'managed',
      managedRuntime: { providerId: 'anthropic', _integrationId: 'int1', externalAgentId: 'ext1' },
    };
  }

  function makeReactionEvent() {
    return {
      emoji: { name: 'thumbs_up', toJSON: () => 'thumbs_up', toString: () => 'thumbs_up' },
      added: true,
      messageId: 'source-msg',
      message: {
        id: 'source-msg',
        text: 'Message with attachment',
        author: {
          userId: 'user1',
          fullName: 'User One',
          userName: 'userone',
          isBot: false,
        },
        attachments: [
          {
            type: 'image',
            name: 'image.png',
            mimeType: 'image/png',
            size: 123,
          },
        ],
      },
      thread: {
        id: 'thread1',
        channelId: 'channel1',
        isDM: false,
      },
    };
  }

  describe('handle', () => {
    it('should forward the resolved context and its bridge URL override to the bridge', async () => {
      const { handler, bridgeExecutor, connectionContextResolver } = makeHandler();
      const context = { tenant: { id: 'org-1', data: { environmentId: 'env-1' } } };
      connectionContextResolver.resolve.resolves({ context, bridgeUrl: 'https://org-1.example.com/api/novu' });

      const message = { ...makeSlackDmMessage(), id: '1777837499.000001' };

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      // The resolver reads the workspace id from the raw payload and the sender from the author.
      expect(connectionContextResolver.resolve.firstCall.args).to.deep.equal([
        config,
        message.raw,
        message.author.userId,
      ]);
      const params = bridgeExecutor.execute.firstCall.args[0];
      expect(params.context).to.deep.equal(context);
      expect(params.bridgeUrlOverride).to.equal('https://org-1.example.com/api/novu');
    });

    it('should persist Slack DMs with a message-rooted platform thread id when the SDK thread id is empty', async () => {
      const { handler, bridgeExecutor, conversationService } = makeHandler();
      const thread = makeSlackDmThread();
      const message = makeSlackDmMessage();
      const expectedThreadId = 'slack:D123:1777837477.371619';

      await handler.handle('agent1', config as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(conversationService.createOrGetConversation.firstCall.args[0].platformThreadId).to.equal(expectedThreadId);
      expect(conversationService.persistInboundMessage.firstCall.args[0].platformThreadId).to.equal(expectedThreadId);
      expect(conversationService.setFirstPlatformMessageId.firstCall.args[3]).to.equal(expectedThreadId);
      expect(bridgeExecutor.execute.firstCall.args[0].platformContext.threadId).to.equal(expectedThreadId);
    });

    it('should fold a same-author burst into one message whose formatted content matches the folded text', async () => {
      const { handler, bridgeExecutor } = makeHandler();
      const paragraph = (value: string) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
      const table = {
        type: 'table',
        children: [
          { type: 'tableRow', children: [{ type: 'tableCell', children: [{ type: 'text', value: 'EMEA' }] }] },
        ],
      };
      const pastedTable = {
        ...makeSlackDmMessage(),
        id: '1777837470.000001',
        text: 'EMEA',
        formatted: { type: 'root', children: [table] },
      };
      const otherAuthor = {
        ...makeSlackDmMessage(),
        id: '1777837472.000001',
        text: 'not mine',
        author: { userId: 'user2', fullName: 'User Two', userName: 'usertwo', isBot: false },
        formatted: { type: 'root', children: [paragraph('not mine')] },
      };
      const fileOnly = {
        ...makeSlackDmMessage(),
        id: '1777837474.000001',
        text: ' ',
        formatted: { type: 'root', children: [paragraph(' ')] },
        attachments: [{ type: 'file', name: 'q3.csv' }],
      };
      const latest = { ...makeSlackDmMessage(), formatted: { type: 'root', children: [paragraph('hello')] } };

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        latest as any,
        AgentEventEnum.ON_MESSAGE,
        { skipped: [pastedTable, otherAuthor, fileOnly], totalSinceLastHandler: 4 } as any
      );

      const sent = bridgeExecutor.execute.firstCall.args[0].message;
      expect(sent.text).to.equal('EMEA\n\nhello');
      expect(sent.formatted).to.deep.equal({ type: 'root', children: [table, paragraph('hello')] });
      expect(sent.attachments.map((a: { name: string }) => a.name)).to.deep.equal(['q3.csv']);
    });

    it('should keep only the approval verdict, text and formatting, when a burst contains one', async () => {
      const { handler, bridgeExecutor } = makeHandler();
      const paragraph = (value: string) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
      const verdict = {
        ...makeSlackDmMessage(),
        id: '1777837470.000001',
        text: 'yes',
        formatted: { type: 'root', children: [paragraph('yes')] },
      };
      const latest = {
        ...makeSlackDmMessage(),
        text: 'also restart *prod*',
        formatted: { type: 'root', children: [paragraph('also restart prod')] },
      };

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        latest as any,
        AgentEventEnum.ON_MESSAGE,
        { skipped: [verdict], totalSinceLastHandler: 2 } as any
      );

      const sent = bridgeExecutor.execute.firstCall.args[0].message;
      expect(sent.text).to.equal('yes');
      expect(sent.formatted).to.deep.equal({ type: 'root', children: [paragraph('yes')] });
    });

    it('should seed Slack thread history before recording a mention even when the conversation already exists', async () => {
      const { handler, conversationService } = makeHandler();
      const mention = {
        id: 'mention-ts',
        text: '<@UBOT> help',
        author: { userId: 'U1', fullName: 'Ada', userName: 'ada', isBot: false },
        isMention: true,
        raw: { type: 'app_mention', thread_ts: 'root-ts' },
        attachments: [],
      };
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        messages: {
          [Symbol.asyncIterator]: async function* () {
            yield mention;
            yield {
              id: 'prior-ts',
              text: 'the deploy failed',
              author: { userId: 'U2', fullName: 'Bob', isBot: false },
            };
          },
        },
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe: sinon.stub().resolves(undefined),
      };

      await handler.handle('agent1', config as any, thread as any, mention as any, AgentEventEnum.ON_MESSAGE);

      expect(conversationService.importInboundMessages.calledOnce).to.equal(true);
      expect(
        conversationService.importInboundMessages.calledBefore(conversationService.persistInboundMessage)
      ).to.equal(true);
      expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.firstCall.args[0]).to.include({
        platformMessageId: 'mention-ts',
        content: '<@UBOT> help',
      });
    });

    it('should hand a managed agent the thread messages it missed between mentions', async () => {
      const { handler, managedAgentService } = makeHandler({
        ...makeResolvedSubscriberOverrides(),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const mention = {
        id: 'mention-ts',
        text: '<@UBOT> ?',
        author: { userId: 'U1', fullName: 'Ada', userName: 'ada', isBot: false },
        isMention: true,
        raw: { type: 'app_mention', thread_ts: 'root-ts' },
        attachments: [],
      };
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        messages: {
          [Symbol.asyncIterator]: async function* () {
            yield mention;
            yield {
              id: 'later-ts',
              text: 'any thoughts on la chapelle ?',
              author: { userId: 'U1', fullName: 'Ada', isBot: false },
            };
            yield {
              id: 'prior-ts',
              text: 'what about hermitage ?',
              author: { userId: 'U1', fullName: 'Ada', isBot: false },
            };
          },
        },
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe: sinon.stub().resolves(undefined),
      };

      await handler.handle('agent1', config as any, thread as any, mention as any, AgentEventEnum.ON_MESSAGE);

      expect(managedAgentService.dispatch.calledOnce).to.equal(true);
      expect(managedAgentService.dispatch.firstCall.args[0].unseenThreadMessages).to.deep.equal([
        { senderName: 'Ada', content: 'what about hermitage ?' },
        { senderName: 'Ada', content: 'any thoughts on la chapelle ?' },
      ]);
    });

    it('drops an unmentioned nested-thread message when mention-only is on', async () => {
      const { handler, conversationService, bridgeExecutor, humanInteractionInbound } = makeHandler();
      const unsubscribe = sinon.stub().resolves(undefined);
      const subscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe,
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: 'the deploy is still failing',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        attachments: [],
      };
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handle(
        'agent1',
        mentionOnlyConfig as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(unsubscribe.calledOnce).to.equal(true);
      expect(subscribe.called).to.equal(false);
      expect(humanInteractionInbound.hasPendingConversationAsk.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    describe('messages that are not for the agent', () => {
      const makeThread = () => ({
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe: sinon.stub().resolves(undefined),
        adapter: { fetchMessages: sinon.stub().resolves({ messages: [] }) },
      });
      const makeMessage = (overrides: Record<string, unknown> = {}) => ({
        id: 'follow-up',
        text: 'the deploy is still failing',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        attachments: [],
        ...overrides,
      });
      const mentionOnly = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      it('forwards what the reply policy drops, and never what it dispatches', async () => {
        const dropped = makeHandler();
        const message = makeMessage();
        const skipped = makeMessage({ id: 'earlier' });
        await dropped.handler.handle(
          'agent1',
          mentionOnly as any,
          makeThread() as any,
          message as any,
          AgentEventEnum.ON_MESSAGE,
          { skipped: [skipped] } as any
        );
        expect(dropped.platformEventIngress.forwardMessages.firstCall.args[1]).to.deep.equal([skipped, message]);
        expect(dropped.bridgeExecutor.execute.called).to.equal(false);

        const dispatched = makeHandler();
        await dispatched.handler.handle(
          'agent1',
          config as any,
          makeThread() as any,
          makeMessage() as any,
          AgentEventEnum.ON_MESSAGE
        );
        expect(dispatched.bridgeExecutor.execute.calledOnce).to.equal(true);
        expect(dispatched.platformEventIngress.forwardMessages.called).to.equal(false);
      });

      it('forwards a channel message without storing it, and dispatches one whose mention the SDK missed', async () => {
        const { handler, inboundDispatcher, platformEventIngress, conversationService, bridgeExecutor } = makeHandler();
        handler.onModuleInit();
        const { onUnaddressedMessage } = inboundDispatcher.registerInboundCallbacks.firstCall.args[0];

        const message = makeMessage();
        await onUnaddressedMessage('agent1', config, makeThread(), message);
        expect(platformEventIngress.forwardMessages.firstCall.args[1]).to.deep.equal([message]);
        expect(conversationService.createOrGetConversation.called).to.equal(false);

        const text = '<@UBOT> are you there?';
        await onUnaddressedMessage('agent1', config, makeThread(), makeMessage({ text, raw: { text } }));
        expect(platformEventIngress.forwardMessages.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('dispatches the message the agent subscribed to, and remembers the subscription', async () => {
        const { handler, conversationService, bridgeExecutor, platformEventIngress } = makeHandler();

        await handler.handle(
          'agent1',
          mentionOnly as any,
          makeThread() as any,
          makeMessage() as any,
          AgentEventEnum.ON_MESSAGE,
          undefined,
          { joinThread: true }
        );

        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
        expect(platformEventIngress.forwardMessages.called).to.equal(false);
        expect(conversationService.updateMetadata.firstCall.args[0]).to.deep.include({
          conversationId: 'conversation1',
          environmentId: 'env1',
          organizationId: 'org1',
          ops: [{ action: 'set', key: '__novu:threadSubscribed', value: true }],
        });
        expect((conversation as any).metadata).to.deep.equal({ '__novu:threadSubscribed': true });

        // The next message in the thread, still without a mention.
        await handler.handle(
          'agent1',
          mentionOnly as any,
          makeThread() as any,
          makeMessage({ id: 'next' }) as any,
          AgentEventEnum.ON_MESSAGE
        );
        expect(bridgeExecutor.execute.calledTwice).to.equal(true);
        expect(conversationService.updateMetadata.calledOnce).to.equal(true);
      });

      it('does not record a message again when the agent joins on one it already has', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler({
          history: [{ _id: 'a1', platformMessageId: 'follow-up', content: 'the deploy is still failing' }],
        });

        await handler.handle(
          'agent1',
          mentionOnly as any,
          makeThread() as any,
          makeMessage() as any,
          AgentEventEnum.ON_MESSAGE,
          undefined,
          { joinThread: true }
        );

        expect(conversationService.persistInboundMessage.called).to.equal(false);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });
    });

    it('drops a nested-thread message whose only bot mention is inside code when mention-only is on', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      const unsubscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: 'try `<@UBOT>` in a snippet',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        attachments: [],
      };
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handle(
        'agent1',
        mentionOnlyConfig as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(unsubscribe.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('dispatches a mention-only message that names the bot outside code even when the adapter missed the flag', async () => {
      const { handler, bridgeExecutor } = makeHandler();
      const unsubscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: '<@UBOT> see `<@UBOT>`',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        raw: { event: { type: 'message', text: '<@UBOT> see `<@UBOT>`' } },
        attachments: [],
      };
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handle(
        'agent1',
        mentionOnlyConfig as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(unsubscribe.called).to.equal(false);
      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
    });

    it('drops a nested-thread message that mentions another user when mention-only is on', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      const unsubscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: 'hey <@U99> take a look',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        raw: { event: { type: 'message', text: 'hey <@U99> take a look' } },
        attachments: [],
      };
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handle(
        'agent1',
        mentionOnlyConfig as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(unsubscribe.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('does not throw or dispatch when the resolved Slack bot user id is not a Slack id', async () => {
      const { handler, conversationService, bridgeExecutor, agentConfigResolver } = makeHandler();
      agentConfigResolver.resolveSlackInstallation.resolves({ token: 'xoxb-test', botUserId: 'not a slack id!' });
      const unsubscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: '<@UBOT> help',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        raw: { event: { type: 'message', text: '<@UBOT> help' } },
        attachments: [],
      };
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handle(
        'agent1',
        mentionOnlyConfig as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(message.isMention).to.equal(false);
      expect(unsubscribe.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('dispatches an unmentioned nested-thread follow-up after the agent has joined', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      const unsubscribe = sinon.stub().resolves(undefined);
      const subscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe,
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: 'the deploy is still failing',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        attachments: [],
      };

      await handler.handle('agent1', config as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(unsubscribe.called).to.equal(false);
      expect(subscribe.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
    });

    describe('smart reply policy', () => {
      const smartConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.SMART, agentName: 'Support Bot' };

      function makeNestedThread() {
        return {
          id: 'slack:C1:root-ts',
          channelId: 'slack:C1',
          isDM: false,
          toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
          startTyping: sinon.stub().resolves(undefined),
          post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
          postEphemeral: sinon.stub().resolves({ id: 'notice', threadId: 'slack:C1:root-ts' }),
          subscribe: sinon.stub().resolves(undefined),
          unsubscribe: sinon.stub().resolves(undefined),
        };
      }

      function makeFollowUp(overrides: Record<string, unknown> = {}) {
        return {
          id: 'follow-up',
          text: 'the deploy is still failing',
          author: { userId: 'U2', fullName: 'Grace', isBot: false },
          isMention: false,
          attachments: [],
          ...overrides,
        };
      }

      const sharedConversation = {
        ...conversation,
        participants: [
          { type: 'subscriber', id: 'sub1' },
          { type: 'subscriber', id: 'sub2' },
        ],
      };

      it('keeps following an unmentioned thread while the same person is talking', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({ author: { userId: 'U1', fullName: 'Ada', isBot: false } }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.called).to.equal(false);
        expect(thread.unsubscribe.called).to.equal(false);
        expect(thread.subscribe.calledOnce).to.equal(true);
        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('names the newcomer and stops answering when a second person speaks', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub2'));
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp() as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.postEphemeral.firstCall.args[0]).to.equal('U2');
        expect(thread.postEphemeral.firstCall.args[2]).to.deep.equal({ fallbackToDM: false });
        expect(thread.post.called).to.equal(false);
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.contain('Grace');
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.contain('Support Bot');
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.called).to.equal(false);
      });

      it('stays in the thread and only refuses a newcomer the access rule denies', async () => {
        const { handler, bridgeExecutor, outboundGateway } = makeHandler({
          ...makeResolvedSubscriberOverrides('sub2'),
          subscriberFindById: sinon.stub().resolves({ _id: 'subscriber-mongo-2', subscriberId: 'sub2', data: {} }),
        });
        const thread = makeNestedThread();
        const ruleConfig = {
          ...smartConfig,
          subscriberAccess: AgentSubscriberAccessEnum.RULE,
          accessRule: { '==': [{ var: 'subscriber.data.tier' }, 'gold'] },
        };

        await handler.handle(
          'agent1',
          ruleConfig as any,
          thread as any,
          makeFollowUp({ isMention: true }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.called).to.equal(false);
        expect(thread.unsubscribe.called).to.equal(false);
        expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.called).to.equal(false);
      });

      it('still answers a newcomer who mentioned the agent, alongside the notice', async () => {
        const { handler, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub2'));
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({ isMention: true }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.contain('Grace');
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('explains itself once in a thread that was already shared, then goes quiet', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub2'));
        conversationService.findByPlatformThread.resolves(sharedConversation);
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp() as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.postEphemeral.firstCall.args[0]).to.equal('U2');
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.contain('Support Bot');
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.not.contain('Grace');
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.calledOnce).to.equal(true);
        expect(conversationService.persistInboundMessage.called).to.equal(false);
        expect(bridgeExecutor.execute.called).to.equal(false);
      });

      it('retries the mention notice in a shared thread when Slack rejects the first post', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub2'));
        conversationService.findByPlatformThread.resolves(sharedConversation);
        const thread = makeNestedThread();
        thread.postEphemeral.onFirstCall().rejects(new Error('slack_rate_limited'));
        thread.postEphemeral.onSecondCall().resolves({ id: 'notice', threadId: 'slack:C1:root-ts' });

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp() as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.called).to.equal(false);
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.persistInboundMessage.called).to.equal(false);
        expect(bridgeExecutor.execute.called).to.equal(false);

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp() as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledTwice).to.equal(true);
        expect(conversationService.updateMetadata.calledOnce).to.equal(true);
        expect(thread.unsubscribe.calledTwice).to.equal(true);
      });

      it('stops answering unmentioned follow-ups when another agent is already in the thread', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        conversationService.countOtherAgentsOnPlatformThread.resolves(1);
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({ author: { userId: 'U1', fullName: 'Ada', isBot: false } }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.postEphemeral.firstCall.args[0]).to.equal('U1');
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.contain('Support Bot');
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.not.contain('Ada');
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.persistInboundMessage.called).to.equal(false);
        expect(bridgeExecutor.execute.called).to.equal(false);
      });

      it('answers a mention when another agent is in the thread, alongside the notice', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        conversationService.countOtherAgentsOnPlatformThread.resolves(1);
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            isMention: true,
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.contain('Support Bot');
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('answers a mention the adapter failed to flag in a multi-agent thread', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        conversationService.countOtherAgentsOnPlatformThread.resolves(1);
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: '<@UBOT> what is the status?',
            isMention: false,
            raw: { event: { type: 'message', text: '<@UBOT> what is the status?' } },
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('answers later mentions in a multi-agent thread without repeating the notice', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        const announcedConversation = {
          ...conversation,
          metadata: { [AGENT_REPLY_METADATA_KEYS.smartMentionRequired]: true },
        };
        conversationService.countOtherAgentsOnPlatformThread.resolves(1);
        conversationService.findByPlatformThread.resolves(announcedConversation);
        conversationService.createOrGetConversation.resolves(announcedConversation);
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            isMention: true,
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.called).to.equal(false);
        expect(conversationService.updateMetadata.called).to.equal(false);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('answers a mention in a shared thread without re-subscribing or re-explaining', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub2'));
        conversationService.findByPlatformThread.resolves(sharedConversation);
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({ isMention: true }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.subscribe.called).to.equal(false);
        expect(thread.postEphemeral.called).to.equal(false);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('names nobody and stops answering when the incumbent mentions a teammate', async () => {
        const { handler, conversationService, bridgeExecutor, agentConfigResolver } = makeHandler(
          makeResolvedSubscriberOverrides('sub1')
        );
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: 'hey <@U99> take a look',
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.postEphemeral.firstCall.args[0]).to.equal('U1');
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.contain('Support Bot');
        expect(thread.postEphemeral.firstCall.args[1].markdown).to.not.contain('Ada');
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.firstCall.args[0].ops).to.deep.equal([
          { action: 'set', key: AGENT_REPLY_METADATA_KEYS.smartMentionRequired, value: true },
        ]);
        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(
          agentConfigResolver.resolveSlackInstallation.calledOnceWith('env1', 'org1', 'slack-main', undefined)
        ).to.equal(true);
        expect(bridgeExecutor.execute.called).to.equal(false);
      });

      it('keeps following when the incumbent only writes a teammate id in code', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: 'see `<@U99>`',
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.called).to.equal(false);
        expect(thread.unsubscribe.called).to.equal(false);
        expect(conversationService.updateMetadata.called).to.equal(false);
        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('keeps following when the smart mention-required flag cannot be persisted', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        conversationService.updateMetadata.rejects(new Error('metadata write failed'));
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: 'hey <@U99> take a look',
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.calledOnce).to.equal(true);
        expect(thread.unsubscribe.called).to.equal(false);
        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('keeps following when the mention notice cannot be posted', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        const thread = makeNestedThread();
        thread.postEphemeral.rejects(new Error('slack_rate_limited'));

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: 'hey <@U99> take a look',
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.called).to.equal(false);
        expect(thread.unsubscribe.called).to.equal(false);
        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('keeps following when native ephemeral delivery is unavailable', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        const thread = makeNestedThread();
        thread.postEphemeral.resolves(null);

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: 'hey <@U99> take a look',
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.postEphemeral.firstCall.args[2]).to.deep.equal({ fallbackToDM: false });
        expect(conversationService.updateMetadata.called).to.equal(false);
        expect(thread.unsubscribe.called).to.equal(false);
        expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('does not mistake a bot-only mention for a teammate when the SDK mention flag is false', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: '<@UBOT> help',
            isMention: false,
            raw: { event: { type: 'message', text: '<@UBOT> help' } },
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.called).to.equal(false);
        expect(thread.unsubscribe.called).to.equal(false);
        expect(conversationService.updateMetadata.called).to.equal(false);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('still answers when the incumbent mentions a teammate and the agent', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            text: '<@UBOT> cc <@U99>',
            isMention: true,
          }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.calledOnce).to.equal(true);
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.updateMetadata.calledOnce).to.equal(true);
        expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      });

      it('stays quiet on a later unmentioned follow-up after a teammate was mentioned', async () => {
        const { handler, conversationService, bridgeExecutor } = makeHandler(makeResolvedSubscriberOverrides('sub1'));
        conversationService.findByPlatformThread.resolves({
          ...conversation,
          metadata: { [AGENT_REPLY_METADATA_KEYS.smartMentionRequired]: true },
        });
        const thread = makeNestedThread();

        await handler.handle(
          'agent1',
          smartConfig as any,
          thread as any,
          makeFollowUp({ author: { userId: 'U1', fullName: 'Ada', isBot: false } }) as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(thread.postEphemeral.called).to.equal(false);
        expect(thread.unsubscribe.calledOnce).to.equal(true);
        expect(conversationService.persistInboundMessage.called).to.equal(false);
        expect(bridgeExecutor.execute.called).to.equal(false);
      });
    });

    it('drops an unmentioned nested-thread message when the agent has not joined yet', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      conversationService.findByPlatformThread.resolves(null);
      const unsubscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: 'the deploy is still failing',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        attachments: [],
      };

      await handler.handle('agent1', config as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(unsubscribe.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('persists a channel-root Slack mention under the spawned thread id', async () => {
      const { handler, conversationService } = makeHandler();
      conversationService.findByPlatformThread.resolves(null);
      const subscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:mention-ts' }),
        subscribe,
        unsubscribe: sinon.stub().resolves(undefined),
      };
      const mention = {
        id: 'mention-ts',
        text: '<@UBOT> help',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: true,
        attachments: [],
      };

      await handler.handle('agent1', config as any, thread as any, mention as any, AgentEventEnum.ON_MESSAGE);

      expect(conversationService.findByPlatformThread.firstCall.args[4]).to.equal('slack:C1:mention-ts');
      expect(conversationService.createOrGetConversation.firstCall.args[0].platformThreadId).to.equal(
        'slack:C1:mention-ts'
      );
      expect(subscribe.calledOnce).to.equal(true);
    });

    it('lets an unmentioned shared-room message settle a pending ask without dispatching a turn', async () => {
      const { handler, conversationService, bridgeExecutor, humanInteractionInbound } = makeHandler();
      humanInteractionInbound.hasPendingConversationAsk.resolves(true);
      const unsubscribe = sinon.stub().resolves(undefined);
      const thread = {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe,
      };
      const message = {
        id: 'follow-up',
        text: 'staging',
        author: { userId: 'U1', fullName: 'Ada', isBot: false },
        isMention: false,
        attachments: [],
      };
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handle(
        'agent1',
        mentionOnlyConfig as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(unsubscribe.called).to.equal(false);
      expect(humanInteractionInbound.tryHandleMessage.calledOnce).to.equal(true);
      expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('should dispatch ON_MESSAGE with humanResponse when a conversation HITL ask settles', async () => {
      const settled = {
        identifier: 'hi_1',
        requestId: 'hr_1',
        kind: HumanInteractionKindEnum.ASK,
        status: HumanInteractionStatusEnum.ANSWERED,
        response: { text: 'staging' },
      };
      const { handler, bridgeExecutor, humanInteractionInbound } = makeHandler();
      humanInteractionInbound.tryHandleMessage.resolves({ outcome: 'settled', settled });

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        makeSlackDmMessage() as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_MESSAGE);
      expect(bridgeExecutor.execute.firstCall.args[0].message).to.not.equal(null);
      expect(bridgeExecutor.execute.firstCall.args[0].humanResponse).to.deep.include({
        requestId: 'hr_1',
        interactionId: 'hi_1',
        kind: HumanInteractionKindEnum.ASK,
        status: HumanInteractionStatusEnum.ANSWERED,
        expired: false,
        text: 'staging',
      });
    });

    it('should dispatch ON_MESSAGE with humanResponse.expired when a conversation HITL ask timed out', async () => {
      const settled = {
        identifier: 'hi_1',
        requestId: 'hr_1',
        kind: HumanInteractionKindEnum.ASK,
        status: HumanInteractionStatusEnum.EXPIRED,
      };
      const { handler, bridgeExecutor, humanInteractionInbound } = makeHandler();
      humanInteractionInbound.tryHandleMessage.resolves({ outcome: 'settled', settled });

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        makeSlackDmMessage() as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_MESSAGE);
      expect(bridgeExecutor.execute.firstCall.args[0].humanResponse).to.deep.include({
        requestId: 'hr_1',
        interactionId: 'hi_1',
        expired: true,
        status: HumanInteractionStatusEnum.EXPIRED,
      });
    });

    it('should not dispatch ON_MESSAGE when conversation HITL consumes the turn', async () => {
      const { handler, bridgeExecutor, humanInteractionInbound } = makeHandler();
      humanInteractionInbound.tryHandleMessage.resolves({ outcome: 'consumed' });

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        makeSlackDmMessage() as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('should skip conversation HITL inbound for human_relay agents', async () => {
      const { handler, humanInteractionInbound, humanRelayRuntime, bridgeExecutor } = makeHandler({
        agentFindOne: sinon.stub().resolves({ _id: 'agent1', runtime: 'human_relay' }),
      });

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        makeSlackDmMessage() as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(humanInteractionInbound.tryHandleMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
      expect(humanRelayRuntime.dispatch.calledOnce).to.equal(true);
    });

    describe('an Agent Inbox agent open to contacts only', () => {
      const contactsOnly = { ...config, isHumanRelay: true, inboxReach: 'contacts' };
      const relayAgent = () => sinon.stub().resolves({ _id: 'agent1', runtime: 'human_relay' });

      async function receive(handler: AgentInboundHandler, agentConfig: Record<string, unknown> = contactsOnly) {
        const thread = makeSlackDmThread();

        await handler.handle(
          'agent1',
          agentConfig as any,
          thread as any,
          makeSlackDmMessage() as any,
          AgentEventEnum.ON_MESSAGE
        );

        return thread;
      }

      it('drops a message from someone who is not a contact before anything about it is saved', async () => {
        const { handler, conversationService, humanRelayRuntime, agentIntegrationRepository } = makeHandler({
          agentFindOne: relayAgent(),
        });

        const thread = await receive(handler);

        expect(conversationService.createOrGetConversation.called).to.equal(false);
        expect(conversationService.persistInboundMessage.called).to.equal(false);
        expect(agentIntegrationRepository.updateOne.called).to.equal(false);
        expect(humanRelayRuntime.dispatch.called).to.equal(false);
        expect(thread.post.called).to.equal(false);
      });

      it('drops a message from a subscriber an agent made up for an unknown sender', async () => {
        const { handler, conversationService, humanRelayRuntime } = makeHandler({
          agentFindOne: relayAgent(),
          subscriberResolve: sinon.stub().resolves('stranger1'),
          subscriberFindById: sinon.stub().resolves({
            _id: 'subscriber-mongo-2',
            subscriberId: 'stranger1',
            data: { [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE },
          }),
        });

        await receive(handler);

        expect(conversationService.createOrGetConversation.called).to.equal(false);
        expect(humanRelayRuntime.dispatch.called).to.equal(false);
      });

      it('takes a message from a contact', async () => {
        const { handler, conversationService, humanRelayRuntime } = makeHandler({
          agentFindOne: relayAgent(),
          ...makeResolvedSubscriberOverrides('ada'),
        });

        await receive(handler);

        expect(conversationService.createOrGetConversation.calledOnce).to.equal(true);
        expect(humanRelayRuntime.dispatch.calledOnce).to.equal(true);
      });

      it('takes a message from anyone while anyone can reach the agent', async () => {
        const { handler, conversationService, humanRelayRuntime } = makeHandler({ agentFindOne: relayAgent() });

        await receive(handler, { ...contactsOnly, inboxReach: 'anyone' });

        expect(conversationService.createOrGetConversation.calledOnce).to.equal(true);
        expect(humanRelayRuntime.dispatch.calledOnce).to.equal(true);
      });
    });

    it('should post no-bridge Slack DM auto-replies with the message-rooted platform thread id', async () => {
      const { handler } = makeHandler({ bridgeError: new NoBridgeUrlError('support-agent') });
      const thread = makeSlackDmThread();
      const message = makeSlackDmMessage();
      const expectedThreadId = 'slack:D123:1777837477.371619';

      thread.post.callsFake(async () => {
        expect(thread.id).to.equal(expectedThreadId);

        return { id: '1777837479.427739', threadId: thread.id };
      });

      await handler.handle('agent1', config as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(thread.post.calledOnce).to.equal(true);
    });

    it('should resolve and hydrate workflow origin through WorkflowOriginService on first reply', async () => {
      const { handler, conversationService, workflowOriginService } = makeHandler(makeResolvedSubscriberOverrides());
      const origin = {
        _id: 'msg1',
        _notificationId: 'notif1',
        identifier: 'D123:1777837477.371619',
      };
      const snapshot = makeOriginSnapshot({ body: 'Order shipped' });

      conversationService.findByPlatformThread.resolves(null);
      workflowOriginService.resolve.resolves({ origin, notificationId: 'notif1' });
      workflowOriginService.resolveForTurn.resolves(snapshot);

      const thread = makeSlackDmThread();
      const message = {
        ...makeSlackDmMessage(),
        id: '1777837480.1',
        raw: { thread_ts: '1777837477.371619' },
      };

      await handler.handle('agent1', config as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(workflowOriginService.resolve.calledOnce).to.equal(true);
      expect(workflowOriginService.resolve.firstCall.args[0]).to.include({
        agentId: 'agent1',
        platformThreadId: 'slack:D123:1777837477.371619',
        subscriberId: 'sub1',
        existingConversation: null,
      });
      expect(conversationService.createOrGetConversation.firstCall.args[0].notificationId).to.equal('notif1');
      expect(workflowOriginService.resolveForTurn.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.firstCall.args[0].resolution.origin).to.equal(origin);
    });

    it('should read the latest persisted origin on later turns when nothing new hydrates', async () => {
      const telegramConfig = {
        ...config,
        platform: AgentPlatformEnum.TELEGRAM,
        integrationIdentifier: 'telegram-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const existingConversation = {
        _id: 'conv1',
        externalSessionId: 'ses_live',
        channels: [{ platform: AgentPlatformEnum.TELEGRAM, _integrationId: 'int1', platformThreadId: 'telegram:42' }],
        participants: [],
      };
      const snapshot = makeOriginSnapshot({
        body: 'Your order shipped',
        platformMessageId: '42',
        payload: { orderId: 'ORD-9' },
        source: 'existing',
      });
      const { handler, conversationService, workflowOriginService, managedAgentService } = makeHandler({
        ...makeResolvedSubscriberOverrides('sub-tg', 'sub-mongo'),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });

      conversationService.findByPlatformThread.resolves(existingConversation);
      conversationService.createOrGetConversation.resolves(existingConversation);
      workflowOriginService.resolve.resolves(null);
      workflowOriginService.resolveForTurn.resolves(snapshot);

      const thread = {
        id: 'telegram:42',
        channelId: '42',
        isDM: true,
        toJSON: () => ({ id: 'telegram:42', channelId: '42', isDM: true }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply-1', threadId: 'telegram:42' }),
      };
      const message = {
        id: 'msg-3',
        threadId: 'telegram:42',
        text: 'and the eta?',
        author: { userId: '42', fullName: 'TG User', userName: 'tguser', isBot: false },
        raw: {},
        attachments: [],
      };

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(workflowOriginService.resolveForTurn.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.firstCall.args[0]).to.include({
        subscriberId: 'sub-tg',
        resolution: null,
      });
      expect(managedAgentService.dispatch.firstCall.args[0].workflowOrigin).to.deep.equal(snapshot);
    });

    it('should leave workflowOrigin unset when nothing was hydrated', async () => {
      const telegramConfig = {
        ...config,
        platform: AgentPlatformEnum.TELEGRAM,
        integrationIdentifier: 'telegram-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const { handler, conversationService, workflowOriginService, managedAgentService } = makeHandler({
        ...makeResolvedSubscriberOverrides('sub-tg', 'sub-mongo'),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });

      conversationService.findByPlatformThread.resolves(null);
      workflowOriginService.resolve.resolves(null);

      const thread = {
        id: 'telegram:42',
        channelId: '42',
        isDM: true,
        toJSON: () => ({ id: 'telegram:42', channelId: '42', isDM: true }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply-1', threadId: 'telegram:42' }),
      };
      const message = {
        id: 'msg-2',
        threadId: 'telegram:42',
        text: 'hello',
        author: { userId: '42', fullName: 'TG User', userName: 'tguser', isBot: false },
        raw: {},
        attachments: [],
      };

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(managedAgentService.dispatch.calledOnce).to.equal(true);
      expect(managedAgentService.dispatch.firstCall.args[0].workflowOrigin).to.equal(undefined);
    });

    it('should not hydrate when WorkflowOriginService.resolve returns null', async () => {
      const { handler, conversationService, workflowOriginService } = makeHandler(makeResolvedSubscriberOverrides());

      conversationService.findByPlatformThread.resolves(null);
      workflowOriginService.resolve.resolves(null);

      await handler.handle(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        makeSlackDmMessage() as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(workflowOriginService.resolve.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.firstCall.args[0].resolution).to.equal(null);
      expect(conversationService.createOrGetConversation.firstCall.args[0].notificationId).to.equal(undefined);
    });

    it('should store and forward inbound WhatsApp attachments', async () => {
      const storedAttachments = [
        {
          type: 'image',
          name: 'photo.jpg',
          mimeType: 'image/jpeg',
          size: 1234,
          storageKey: 'org1/env1/agents/conversation1/whatsapp-msg/0-photo.jpg',
          url: 'https://signed/read',
        },
      ];
      const { handler, attachmentStorage, bridgeExecutor, conversationService } = makeHandler({ storedAttachments });
      const whatsappConfig = {
        ...config,
        platform: 'whatsapp',
        integrationIdentifier: 'whatsapp-main',
      };
      const thread = {
        id: 'whatsapp:15551234567',
        channelId: 'whatsapp:15551234567',
        isDM: true,
        toJSON: () => ({ id: 'whatsapp:15551234567' }),
        startTyping: sinon.stub().resolves(undefined),
      };
      const message = {
        id: 'whatsapp-msg',
        text: 'photo',
        author: {
          userId: '15557654321',
          fullName: 'User One',
          userName: 'userone',
          isBot: false,
        },
        attachments: [
          {
            type: 'image',
            name: 'photo.jpg',
            mimeType: 'image/jpeg',
            size: 1234,
          },
        ],
      };

      await handler.handle('agent1', whatsappConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(attachmentStorage.storeInbound.calledOnceWith(message.attachments)).to.equal(true);
      expect(attachmentStorage.storeInbound.firstCall.args[1].platform).to.equal('whatsapp');
      expect(conversationService.persistInboundMessage.firstCall.args[0].richContent).to.deep.equal({
        attachments: [
          {
            type: 'image',
            name: 'photo.jpg',
            mimeType: 'image/jpeg',
            size: 1234,
            storageKey: 'org1/env1/agents/conversation1/whatsapp-msg/0-photo.jpg',
          },
        ],
      });
      expect(bridgeExecutor.execute.firstCall.args[0].storedAttachments).to.deep.equal(storedAttachments);
    });

    it('should reply with no-access message for managed agents when subscriber is unresolved', async () => {
      const restrictedConfig = {
        ...config,
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };
      const { handler, managedAgentService, outboundGateway, subscriberResolver } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeSlackDmThread();
      const message = makeSlackDmMessage();

      await handler.handle('agent1', restrictedConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(subscriberResolver.resolveOrProvision.called).to.equal(false);
      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1]).to.deep.equal({
        markdown: UNRESOLVED_SUBSCRIBER_ACCESS_REPLY,
      });
    });

    it('should still reply for custom-code restricted agents when subscriber resolution errors', async () => {
      const restrictedConfig = {
        ...config,
        isManaged: false,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };
      const { handler, bridgeExecutor, outboundGateway, inboundAck } = makeHandler({
        subscriberResolve: sinon.stub().rejects(new Error('mongo timeout')),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves({ _id: 'agent1', runtime: 'bridge' }),
      });
      const thread = makeSlackDmThread();
      const message = makeSlackDmMessage();

      await handler.handle('agent1', restrictedConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      // Transient failures are not the unlinked-sender case — keep the plain reply and never dispatch.
      expect(bridgeExecutor.execute.called).to.equal(false);
      expect(inboundAck.showWorkingSignal.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1]).to.deep.equal({
        markdown: UNRESOLVED_SUBSCRIBER_TRANSIENT_REPLY,
      });
    });

    it('should dispatch custom-code open agents with a null subscriber when the sender is unknown', async () => {
      const openConfig = {
        ...config,
        isManaged: false,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'should-not-provision' });
      const { handler, bridgeExecutor, outboundGateway, subscriberResolver, inboundAck } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves({ _id: 'agent1', runtime: 'bridge' }),
      });
      const thread = makeSlackDmThread();
      const message = makeSlackDmMessage();

      await handler.handle('agent1', openConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.called).to.equal(false);
      expect(subscriberResolver.resolveSubscriber.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.called).to.equal(false);
      expect(inboundAck.showWorkingSignal.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].subscriber).to.equal(null);
    });

    it('should reply with email-specific no-access message when sender email is unknown', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };
      const senderEmail = 'unknown@example.com';
      const { handler, managedAgentService, outboundGateway, subscriberResolver } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      const message = makeEmailDmMessage(senderEmail);

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(subscriberResolver.resolveOrProvision.called).to.equal(false);
      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.include(senderEmail);
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.include('known user');
    });

    it('should reply with transient copy and log a structured warn when subscriber resolution errors (email)', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
      };
      const senderEmail = 'known@example.com';
      const { handler, logger, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolve: sinon.stub().rejects(new Error('mongo timeout')),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      const message = makeEmailDmMessage(senderEmail);

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      // A broken lookup must not blame the sender's address.
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.equal(UNRESOLVED_SUBSCRIBER_TRANSIENT_REPLY);
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.not.include(senderEmail);

      const gateWarn = logger.warn
        .getCalls()
        .find((call) => typeof call.args[0] === 'object' && call.args[0]?.resolutionOutcome);
      if (!gateWarn) {
        expect.fail('expected a structured unresolved-subscriber warn');
      }
      expect(gateWarn.args[0]).to.include({
        environmentId: 'env1',
        organizationId: 'org1',
        platform: AgentPlatformEnum.EMAIL,
        senderPlatformUserId: senderEmail,
        resolutionOutcome: 'error',
      });
    });

    it('should reclassify a resolved id whose subscriber record cannot be loaded as a transient error', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
      };
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolve: sinon.stub().resolves('ghost-subscriber'),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      const message = makeEmailDmMessage('known@example.com');

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(managedAgentService.dispatch.called).to.equal(false);
      // Internal inconsistency, not a sender problem — must not blame the address.
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.equal(UNRESOLVED_SUBSCRIBER_TRANSIENT_REPLY);
    });

    it('never dispatches a keyless email turn, even when the subscriber is unresolved', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isKeyless: true,
        isManaged: true,
      };
      const senderEmail = 'tester@example.com';
      const { handler, managedAgentService, outboundGateway, conversationService } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      const message = makeEmailDmMessage(senderEmail);

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(outboundGateway.replyOnThread.called).to.equal(false);
      expect(outboundGateway.replyOnThreadWithCard.called).to.equal(false);
      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
    });

    it('should still gate keyless managed agents on non-email platforms when subscriber is unresolved', async () => {
      const keylessSlackConfig = {
        ...config,
        platform: AgentPlatformEnum.SLACK,
        isKeyless: true,
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeSlackDmThread();
      const message = makeSlackDmMessage();

      await handler.handle(
        'agent1',
        keylessSlackConfig as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1]).to.deep.equal({
        markdown: UNRESOLVED_SUBSCRIBER_ACCESS_REPLY,
      });
    });

    it('should route an open-access email agent through resolveOrProvision and dispatch', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const senderEmail = 'newcomer@example.com';
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-provisioned' });
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves({ _id: 'sub-mongo', subscriberId: 'sub-provisioned' }),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      const message = makeEmailDmMessage(senderEmail);

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.calledOnce).to.equal(true);
      expect(resolveOrProvision.firstCall.args[0]).to.include({
        platform: AgentPlatformEnum.EMAIL,
        platformUserId: senderEmail,
      });
      expect(outboundGateway.replyOnThread.called).to.equal(false);
      expect(managedAgentService.dispatch.calledOnce).to.equal(true);
    });

    it('should not auto-provision for a keyless open-access email agent (demo path owns provisioning)', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isKeyless: true,
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-provisioned' });
      const { handler, managedAgentService } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      const message = makeEmailDmMessage('demo@example.com');

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.called).to.equal(false);
      expect(managedAgentService.dispatch.called).to.equal(false);
    });

    it('replies with the claim card the gate hands back, and keeps the once-flag', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isKeyless: true,
      };
      const address = 'owner@example.com';
      const {
        handler,
        managedAgentService,
        outboundGateway,
        keylessEmailGate,
        connectClaimTokenService,
        conversationService,
      } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      keylessEmailGate.resolveOperatorClaimCard.resolves({ title: 'Sign up free', url: 'https://claim.test' });
      const thread = { ...makeEmailDmThread(), id: `email:${encodeURIComponent(address)}:abc` };
      const message = makeEmailDmMessage(address);

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(conversationService.persistInboundMessage.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThreadWithCard.calledOnce).to.equal(true);
      // The gate takes the flag before it returns a card. A sent card keeps it.
      expect(connectClaimTokenService.tryMarkSignupCtaPosted.called).to.equal(false);
      expect(connectClaimTokenService.releaseSignupCtaPosted.called).to.equal(false);
      expect(keylessEmailGate.resolveOperatorClaimCard.firstCall.args[0]).to.deep.equal({
        environmentId: 'env1',
        organizationId: 'org1',
        agentId: 'agent1',
        sender: address,
      });
    });

    it('releases the once-flag when the claim email fails to send', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isKeyless: true,
      };
      const address = 'owner@example.com';
      const { handler, outboundGateway, keylessEmailGate, connectClaimTokenService } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      keylessEmailGate.resolveOperatorClaimCard.resolves({ title: 'Sign up free', url: 'https://claim.test' });
      outboundGateway.replyOnThreadWithCard.rejects(new Error('smtp down'));
      const thread = { ...makeEmailDmThread(), id: `email:${encodeURIComponent(address)}:abc` };

      await handler.handle(
        'agent1',
        emailConfig as any,
        thread as any,
        makeEmailDmMessage(address) as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(connectClaimTokenService.releaseSignupCtaPosted.calledOnceWith('human-email:env1')).to.equal(true);
    });

    it('stays silent, and marks nothing, when the gate withholds a card', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isKeyless: true,
      };
      const address = 'owner@example.com';
      const thread = { ...makeEmailDmThread(), id: `email:${encodeURIComponent(address)}:abc` };
      const withheld = makeHandler({ subscriberResolve: sinon.stub().resolves(null) });

      await withheld.handler.handle(
        'agent1',
        emailConfig as any,
        thread as any,
        makeEmailDmMessage(address) as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(withheld.outboundGateway.replyOnThreadWithCard.called).to.equal(false);
      expect(withheld.connectClaimTokenService.tryMarkSignupCtaPosted.called).to.equal(false);
      expect(withheld.managedAgentService.dispatch.called).to.equal(false);
    });

    it('should not resolve or provision an identity for a spoofed (unverified) open-access email sender', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      // On unpatched code the open-access path provisions/looks up the forged
      // address, handing the attacker a subscriber identity.
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-provisioned' });
      const resolveOnly = sinon.stub().resolves('victim-subscriber');
      const { handler, subscriberResolver, managedAgentService, outboundGateway, conversationService } = makeHandler({
        subscriberResolve: resolveOnly,
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves({ _id: 'victim-mongo', subscriberId: 'victim-subscriber' }),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      // Attacker spoofs a real subscriber's address; DKIM/SPF failed upstream.
      const message = makeEmailDmMessage('victim@example.com', { dkim: 'failed', spf: 'failed' });

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(subscriberResolver.resolveOrProvision.called).to.equal(false);
      expect(subscriberResolver.resolveSubscriber.called).to.equal(false);
      // No identity resolved → handler gate blocks dispatch with verification copy.
      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.include('DKIM/SPF');
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.include('victim@example.com');
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.not.include('known user');
      expect(conversationService.persistInboundMessage.firstCall.args[0].accessRefused).to.equal(true);
    });

    it('should not map a spoofed (unverified) email onto an existing subscriber for a restricted agent', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };
      // On unpatched code this lookup returns the victim's subscriberId from the
      // forged `From`, letting the attacker act as the victim. A single failing
      // verdict (SPF passes, DKIM fails) must still be treated as unverified.
      const resolveOnly = sinon.stub().resolves('victim-subscriber');
      const { handler, subscriberResolver, subscriberRepository, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolve: resolveOnly,
        subscriberFindById: sinon.stub().resolves({ _id: 'victim-mongo', subscriberId: 'victim-subscriber' }),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      const message = makeEmailDmMessage('victim@example.com', { dkim: 'failed', spf: 'pass' });

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(subscriberResolver.resolveSubscriber.called).to.equal(false);
      expect(subscriberRepository.findBySubscriberId.called).to.equal(false);
      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.include('DKIM/SPF');
      expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.not.include('known user');
    });

    it('should resolve identity for a DKIM/SPF-verified restricted email sender', async () => {
      const emailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };
      const resolveOnly = sinon.stub().resolves('known-subscriber');
      const { handler, subscriberResolver, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolve: resolveOnly,
        subscriberFindById: sinon.stub().resolves({ _id: 'known-mongo', subscriberId: 'known-subscriber' }),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeEmailDmThread();
      // Defaults to a verified (dkim/spf pass) sender.
      const message = makeEmailDmMessage('member@example.com');

      await handler.handle('agent1', emailConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(subscriberResolver.resolveSubscriber.calledOnce).to.equal(true);
      expect(managedAgentService.dispatch.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.called).to.equal(false);
    });

    describe('when DKIM and SPF passed, but for which domain', () => {
      const restrictedEmailConfig = {
        ...config,
        platform: AgentPlatformEnum.EMAIL,
        integrationIdentifier: 'email-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };

      function makeRestrictedEmailHandler() {
        return makeHandler({
          subscriberResolve: sinon.stub().resolves('known-subscriber'),
          subscriberFindById: sinon.stub().resolves({ _id: 'known-mongo', subscriberId: 'known-subscriber' }),
          agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
        });
      }

      it("should not map the From address's subscriber when both checks passed for another domain", async () => {
        const { handler, subscriberResolver, managedAgentService, outboundGateway } = makeRestrictedEmailHandler();
        // The attacker signs as, and sends through, their own domain, then writes the victim's address in From.
        const message = makeEmailDmMessage('victim@example.com', {
          dkimDomains: ['evil.example'],
          spfDomain: 'evil.example',
        });

        await handler.handle(
          'agent1',
          restrictedEmailConfig as any,
          makeEmailDmThread() as any,
          message as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(subscriberResolver.resolveSubscriber.called).to.equal(false);
        expect(managedAgentService.dispatch.called).to.equal(false);
        expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
        expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.include('DKIM/SPF');
        expect(outboundGateway.replyOnThread.firstCall.args[1].markdown).to.not.include('known user');
      });

      it("should resolve the sender when a DKIM signature is from the sender's domain", async () => {
        const { handler, subscriberResolver, managedAgentService, outboundGateway } = makeRestrictedEmailHandler();
        // SPF passed only for the email service's bounce domain, but DKIM aligns.
        const message = makeEmailDmMessage('member@example.com', {
          dkimDomains: ['esp.example', 'example.com'],
          spfDomain: 'bounces.esp.example',
        });

        await handler.handle(
          'agent1',
          restrictedEmailConfig as any,
          makeEmailDmThread() as any,
          message as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(subscriberResolver.resolveSubscriber.calledOnce).to.equal(true);
        expect(managedAgentService.dispatch.calledOnce).to.equal(true);
        expect(outboundGateway.replyOnThread.called).to.equal(false);
      });

      it("should resolve the sender when SPF passed for a subdomain of the sender's domain", async () => {
        const { handler, subscriberResolver, managedAgentService } = makeRestrictedEmailHandler();
        const message = makeEmailDmMessage('member@example.com', {
          dkimDomains: ['esp.example'],
          spfDomain: 'em123.example.com',
        });

        await handler.handle(
          'agent1',
          restrictedEmailConfig as any,
          makeEmailDmThread() as any,
          message as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(subscriberResolver.resolveSubscriber.calledOnce).to.equal(true);
        expect(managedAgentService.dispatch.calledOnce).to.equal(true);
      });

      it('should trust the verdicts alone for a payload without the domains, and log it', async () => {
        const { handler, logger, subscriberResolver, managedAgentService } = makeRestrictedEmailHandler();
        // Queued by an inbound-mail service that predates the domains, e.g. during a deploy.
        const message = makeEmailDmMessage('member@example.com', { withoutDomains: true });

        await handler.handle(
          'agent1',
          restrictedEmailConfig as any,
          makeEmailDmThread() as any,
          message as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(subscriberResolver.resolveSubscriber.calledOnce).to.equal(true);
        expect(managedAgentService.dispatch.calledOnce).to.equal(true);
        const warnings = logger.warn.getCalls().map((call) => String(call.args[1]));
        expect(warnings.some((text) => text.startsWith('Inbound email payload has no DKIM/SPF domains'))).to.equal(
          true
        );
      });

      it('should still require both checks to pass when the domains align', async () => {
        const { handler, subscriberResolver, managedAgentService } = makeRestrictedEmailHandler();
        const message = makeEmailDmMessage('member@example.com', {
          spf: 'failed',
          dkimDomains: ['example.com'],
          spfDomain: 'example.com',
        });

        await handler.handle(
          'agent1',
          restrictedEmailConfig as any,
          makeEmailDmThread() as any,
          message as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(subscriberResolver.resolveSubscriber.called).to.equal(false);
        expect(managedAgentService.dispatch.called).to.equal(false);
      });
    });

    it('should route an open-access WhatsApp agent through resolveOrProvision and dispatch', async () => {
      const whatsappConfig = {
        ...config,
        platform: AgentPlatformEnum.WHATSAPP,
        integrationIdentifier: 'whatsapp-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const senderPhone = '+15551234567';
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-provisioned' });
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves({ _id: 'sub-mongo', subscriberId: 'sub-provisioned' }),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeWhatsAppDmThread();
      const message = makeWhatsAppDmMessage(senderPhone);

      await handler.handle('agent1', whatsappConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.calledOnce).to.equal(true);
      expect(resolveOrProvision.firstCall.args[0]).to.include({
        platform: AgentPlatformEnum.WHATSAPP,
        platformUserId: senderPhone,
      });
      expect(outboundGateway.replyOnThread.called).to.equal(false);
      expect(managedAgentService.dispatch.calledOnce).to.equal(true);
    });

    it('should not auto-provision for a restricted WhatsApp agent and keep the no-access gate', async () => {
      const whatsappConfig = {
        ...config,
        platform: AgentPlatformEnum.WHATSAPP,
        integrationIdentifier: 'whatsapp-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.RESTRICTED,
      };
      const senderPhone = '+15559876543';
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-provisioned' });
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeWhatsAppDmThread();
      const message = makeWhatsAppDmMessage(senderPhone);

      await handler.handle('agent1', whatsappConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.called).to.equal(false);
      expect(managedAgentService.dispatch.called).to.equal(false);
      expect(outboundGateway.replyOnThread.calledOnce).to.equal(true);
      expect(outboundGateway.replyOnThread.firstCall.args[1]).to.deep.equal({
        markdown: UNRESOLVED_SUBSCRIBER_ACCESS_REPLY,
      });
    });

    it('should call resolveOrProvision for an open Telegram DM (chatId equals author userId)', async () => {
      const telegramConfig = {
        ...config,
        platform: AgentPlatformEnum.TELEGRAM,
        integrationIdentifier: 'telegram-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-tg' });
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves({ _id: 'sub-mongo', subscriberId: 'sub-tg' }),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = {
        id: 'telegram:42',
        channelId: '42',
        isDM: true,
        toJSON: () => ({ id: 'telegram:42', channelId: '42', isDM: true }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply-1', threadId: 'telegram:42' }),
      };
      const message = {
        id: 'msg-1',
        threadId: 'telegram:42',
        text: 'hello',
        author: { userId: '42', fullName: 'TG User', userName: 'tguser', isBot: false },
        raw: {},
        attachments: [],
      };

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.calledOnce).to.equal(true);
      expect(resolveOrProvision.firstCall.args[0]).to.include({
        platform: AgentPlatformEnum.TELEGRAM,
        platformUserId: '42',
      });
      expect(outboundGateway.replyOnThread.called).to.equal(false);
      expect(managedAgentService.dispatch.calledOnce).to.equal(true);
    });

    it('should not call resolveOrProvision for an open Telegram group chat', async () => {
      const telegramConfig = {
        ...config,
        platform: AgentPlatformEnum.TELEGRAM,
        integrationIdentifier: 'telegram-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-tg' });
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      // Group: chat.id (-100…) ≠ from.id (user).
      const thread = {
        id: 'telegram:-100123',
        channelId: '-100123',
        isDM: false,
        toJSON: () => ({ id: 'telegram:-100123', channelId: '-100123', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply-1', threadId: 'telegram:-100123' }),
        unsubscribe: sinon.stub().resolves(undefined),
      };
      const message = {
        id: 'msg-1',
        threadId: 'telegram:-100123',
        text: 'hello group',
        author: { userId: '42', fullName: 'TG User', userName: 'tguser', isBot: false },
        raw: {},
        attachments: [],
      };

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.called).to.equal(false);
      expect(managedAgentService.dispatch.called).to.equal(false);
      // Managed open leftovers (Telegram group) skip silently — no denial spam.
      expect(outboundGateway.replyOnThread.called).to.equal(false);
    });

    it('should dispatch custom-code open Telegram group turns with null subscriber and no denial reply', async () => {
      const telegramConfig = {
        ...config,
        platform: AgentPlatformEnum.TELEGRAM,
        integrationIdentifier: 'telegram-main',
        isManaged: false,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const { handler, bridgeExecutor, outboundGateway } = makeHandler({
        subscriberResolve: sinon.stub().resolves(null),
        subscriberFindById: sinon.stub().resolves(null),
        agentFindOne: sinon.stub().resolves({ _id: 'agent1', runtime: 'bridge' }),
      });
      const thread = {
        id: 'telegram:-100123',
        channelId: '-100123',
        isDM: false,
        toJSON: () => ({ id: 'telegram:-100123', channelId: '-100123', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply-1', threadId: 'telegram:-100123' }),
        unsubscribe: sinon.stub().resolves(undefined),
      };
      const message = {
        id: 'msg-1',
        threadId: 'telegram:-100123',
        text: 'hello group',
        author: { userId: '42', fullName: 'TG User', userName: 'tguser', isBot: false },
        isMention: true,
        raw: {},
        attachments: [],
      };

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(outboundGateway.replyOnThread.called).to.equal(false);
      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].subscriber).to.equal(null);
    });

    it('should route an open-access Sendblue agent through resolveOrProvision and dispatch', async () => {
      const sendblueConfig = {
        ...config,
        platform: AgentPlatformEnum.SENDBLUE,
        integrationIdentifier: 'sendblue-main',
        isManaged: true,
        subscriberAccess: AgentSubscriberAccessEnum.OPEN,
      };
      const senderPhone = '+15551234567';
      const resolveOrProvision = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-sendblue' });
      const { handler, managedAgentService, outboundGateway } = makeHandler({
        subscriberResolveOrProvision: resolveOrProvision,
        subscriberFindById: sinon.stub().resolves({ _id: 'sub-mongo', subscriberId: 'sub-sendblue' }),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = {
        id: 'sendblue:+15557654321:+15551234567',
        channelId: 'sendblue:+15557654321:+15551234567',
        isDM: true,
        toJSON: () => ({
          id: 'sendblue:+15557654321:+15551234567',
          channelId: 'sendblue:+15557654321:+15551234567',
          isDM: true,
        }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'sb-reply-1', threadId: 'sendblue:+15557654321:+15551234567' }),
      };
      const message = {
        id: 'sb-msg-1',
        threadId: 'sendblue:+15557654321:+15551234567',
        text: 'hello',
        author: {
          userId: senderPhone,
          fullName: 'SMS Sender',
          userName: senderPhone,
          isBot: false,
        },
        raw: {},
        attachments: [],
      };

      await handler.handle('agent1', sendblueConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(resolveOrProvision.calledOnce).to.equal(true);
      expect(resolveOrProvision.firstCall.args[0]).to.include({
        platform: AgentPlatformEnum.SENDBLUE,
        platformUserId: senderPhone,
      });
      expect(outboundGateway.replyOnThread.called).to.equal(false);
      expect(managedAgentService.dispatch.calledOnce).to.equal(true);
    });
  });

  describe('WhatsApp code binding', () => {
    const whatsAppConfig = {
      environmentId: 'env1',
      organizationId: 'org1',
      platform: AgentPlatformEnum.WHATSAPP,
      integrationIdentifier: 'whatsapp-main',
      integrationId: 'integration1',
      agentIdentifier: 'human-relay',
      isHumanRelay: true,
      acknowledgeOnReceived: false,
      subscriberAccess: AgentSubscriberAccessEnum.OPEN,
    };

    it('stops a message that carried a code before the sender is resolved', async () => {
      const { handler, whatsAppBindInbound, subscriberResolver, conversationService } = makeHandler();
      whatsAppBindInbound.tryConsume.resolves(null);
      const message = { id: 'wamid-1', text: 'Connect me to ada: BCDF-GHJK', author: { userId: '15550100199' } };

      await handler.handle('agent1', whatsAppConfig as any, {} as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(whatsAppBindInbound.tryConsume.calledOnce).to.equal(true);
      expect(subscriberResolver.resolveSubscriber.called).to.equal(false);
      expect(subscriberResolver.resolveOrProvision.called).to.equal(false);
      expect(conversationService.createOrGetConversation.called).to.equal(false);
    });
  });

  describe('Telegram /start subscriber-link handling', () => {
    const telegramConfig = {
      environmentId: 'env1',
      organizationId: 'org1',
      platform: AgentPlatformEnum.TELEGRAM,
      integrationIdentifier: 'telegram-main',
      integrationId: 'integration1',
      agentIdentifier: 'support-agent',
      acknowledgeOnReceived: false,
      // Plain (non-/start) messages need open access to reach the bridge without a linked subscriber.
      subscriberAccess: AgentSubscriberAccessEnum.OPEN,
    };

    const matchingStartPayload = {
      _environmentId: 'env1',
      _organizationId: 'org1',
      linkScope: { mode: 'agent' as const, agentIdentifier: 'support-agent' },
      _integrationId: 'integration1',
      subscriberId: 'ext-sub-1',
    };

    function makeTelegramThread() {
      const post = sinon.stub().resolves({ id: 'reply-1', threadId: 'telegram:42' });

      return {
        id: 'telegram:42',
        channelId: '42',
        isDM: true,
        toJSON: () => ({ id: 'telegram:42', channelId: '42', isDM: true }),
        startTyping: sinon.stub().resolves(undefined),
        post,
      };
    }

    function makeStartMessage(text: string) {
      return {
        id: 'msg-1',
        threadId: 'telegram:42',
        text,
        author: { userId: '42', fullName: 'TG User', userName: 'tguser', isBot: false },
        raw: { message: { chat: { id: 42 } } },
        attachments: [],
      };
    }

    it('atomically consumes start code and links subscriber on matching scope, skipping bridge', async () => {
      const linkTelegramExecute = sinon.stub().resolves({
        created: true,
        subscriberId: 'ext-sub-1',
        linkScope: { mode: 'agent', agentIdentifier: 'support-agent' },
      });
      const startCodeConsume = sinon.stub().resolves({ status: 'consumed', payload: matchingStartPayload });
      const { handler, bridgeExecutor, linkTelegramChatToSubscriber, conversationService, startCodeService } =
        makeHandler({
          linkTelegramExecute,
          startCodeConsume,
        });
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start AbCdEfGhIjKlMnOpQrStUvWxYz012345');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(startCodeService.consumeIfMatches.calledOnce).to.equal(true);
      const scope = startCodeService.consumeIfMatches.firstCall.args[1];
      expect(scope).to.deep.equal({
        environmentId: 'env1',
        organizationId: 'org1',
        integrationId: 'integration1',
        linkScope: { mode: 'agent', agentIdentifier: 'support-agent' },
      });
      expect(linkTelegramChatToSubscriber.execute.calledOnce).to.equal(true);
      const cmd = linkTelegramChatToSubscriber.execute.firstCall.args[0];
      expect(cmd.environmentId).to.equal('env1');
      expect(cmd.subscriberId).to.equal('ext-sub-1');
      expect(cmd.chatId).to.equal('42');
      expect(cmd.linkScope).to.deep.equal({ mode: 'agent', agentIdentifier: 'support-agent' });
      expect(thread.post.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.called).to.equal(false);
      expect(conversationService.createOrGetConversation.called).to.equal(false);
    });

    it('replies with the duplicate message when the chat was already linked', async () => {
      const linkTelegramExecute = sinon.stub().resolves({
        created: false,
        subscriberId: 'sub-1',
        linkScope: { mode: 'agent', agentIdentifier: 'support-agent' },
      });
      const { handler, bridgeExecutor } = makeHandler({
        linkTelegramExecute,
        startCodeConsume: sinon.stub().resolves({ status: 'consumed', payload: matchingStartPayload }),
      });
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start validcode');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(thread.post.calledOnce).to.equal(true);
      expect(thread.post.firstCall.args[0]).to.match(/already connected/i);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('keeps the handle of the person who linked, for the chat they linked', async () => {
      const linkTelegramExecute = sinon.stub().resolves({
        created: true,
        subscriberId: 'ext-sub-1',
        linkScope: { mode: 'agent', agentIdentifier: 'support-agent' },
      });
      const { handler, contactHandles } = makeHandler({
        linkTelegramExecute,
        startCodeConsume: sinon.stub().resolves({ status: 'consumed', payload: matchingStartPayload }),
      });
      const message = makeStartMessage('/start validcode');

      await handler.handle(
        'agent1',
        telegramConfig as any,
        makeTelegramThread() as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(contactHandles.refresh.calledOnce).to.equal(true);
      expect(contactHandles.refresh.firstCall.args[0]).to.deep.equal({
        config: telegramConfig,
        subscriberId: 'ext-sub-1',
        platformUserId: '42',
        message,
      });
    });

    it('does not mark connectedAt when the dashboard Web Chat tester identity sends a message', async () => {
      const dashboardSubscriberId = buildDashboardWebChatSubscriberId('user-123');
      const { handler, agentIntegrationRepository } = makeHandler({
        ...makeResolvedSubscriberOverrides(dashboardSubscriberId),
        agentFindOne: sinon.stub().resolves(makeManagedAgentStub()),
      });
      const thread = makeTelegramThread();
      const message = makeStartMessage('hello from dashboard tester');

      await handler.handle(
        'agent1',
        { ...telegramConfig, isManaged: true } as any,
        thread as any,
        message as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(agentIntegrationRepository.updateOne.called).to.equal(false);
    });

    it('marks the integration connected when the dashboard test identity sends a follow-up message after linking', async () => {
      const { handler, agentIntegrationRepository } = makeHandler();
      const thread = makeTelegramThread();
      const message = makeStartMessage('hello from onboarding test');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(agentIntegrationRepository.updateOne.calledOnce).to.equal(true);
      const [filter, update] = agentIntegrationRepository.updateOne.firstCall.args;
      expect(filter).to.deep.equal({
        _environmentId: 'env1',
        _organizationId: 'org1',
        _agentId: 'agent1',
        _integrationId: 'integration1',
        $or: [{ connectedAt: null }, { connectedAt: { $exists: false } }, { connectedAt: { $lte: new Date(0) } }],
      });
      expect(update.$set.connectedAt).to.be.instanceOf(Date);
    });

    it('does not mark the integration connected when a /start code is consumed', async () => {
      const { handler, agentIntegrationRepository } = makeHandler({
        linkTelegramExecute: sinon.stub().resolves({
          created: true,
          subscriberId: 'ext-sub-1',
          linkScope: { mode: 'agent', agentIdentifier: 'support-agent' },
        }),
        startCodeConsume: sinon.stub().resolves({ status: 'consumed', payload: matchingStartPayload }),
      });
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start enduser');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(agentIntegrationRepository.updateOne.called).to.equal(false);
    });

    it('replies with wrong-bot message when start code targets a different integration', async () => {
      const { handler, bridgeExecutor, linkTelegramChatToSubscriber } = makeHandler({
        startCodeConsume: sinon.stub().resolves({
          status: 'mismatch',
          payload: { ...matchingStartPayload, _integrationId: 'other-integration' },
        }),
      });
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start validcode');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(linkTelegramChatToSubscriber.execute.called).to.equal(false);
      expect(thread.post.firstCall.args[0]).to.match(/issued for this bot/i);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('replies with expired message when code is missing and chat has no endpoint', async () => {
      const { handler, bridgeExecutor } = makeHandler({
        findTelegramEndpointByIdentity: sinon.stub().resolves(null),
      });
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start unknowncode');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(thread.post.firstCall.args[0]).to.match(/expired/i);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('replies already connected when code is consumed but chat endpoint still exists', async () => {
      const { handler, bridgeExecutor } = makeHandler({
        startCodeConsume: sinon.stub().resolves({ status: 'missing' }),
        findTelegramEndpointByIdentity: sinon.stub().resolves({ subscriberId: 'sub-1' }),
      });
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start reused');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(thread.post.firstCall.args[0]).to.match(/already connected/i);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('does not mark connectedAt when a stale /start code re-tap finds an existing endpoint', async () => {
      const { handler, agentIntegrationRepository } = makeHandler({
        startCodeConsume: sinon.stub().resolves({ status: 'missing' }),
        findTelegramEndpointByIdentity: sinon.stub().resolves({ subscriberId: 'ext-sub-1' }),
      });
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start reused');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(agentIntegrationRepository.updateOne.called).to.equal(false);
    });

    it('falls through to normal inbound processing for plain Telegram messages (no /start)', async () => {
      const { handler, bridgeExecutor, linkTelegramChatToSubscriber, conversationService } = makeHandler();
      const thread = makeTelegramThread();
      const message = makeStartMessage('hi there');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(linkTelegramChatToSubscriber.execute.called).to.equal(false);
      expect(conversationService.createOrGetConversation.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
    });

    it('falls through to normal inbound processing for /start with no payload (bare command)', async () => {
      const { handler, linkTelegramChatToSubscriber, conversationService } = makeHandler();
      const thread = makeTelegramThread();
      const message = makeStartMessage('/start');

      await handler.handle('agent1', telegramConfig as any, thread as any, message as any, AgentEventEnum.ON_MESSAGE);

      expect(linkTelegramChatToSubscriber.execute.called).to.equal(false);
      expect(conversationService.createOrGetConversation.calledOnce).to.equal(true);
    });
  });

  function makeActionThread() {
    return {
      id: 'thread1',
      channelId: 'channel1',
      isDM: false,
      post: sinon.stub().resolves({ id: 'reply', threadId: 'thread1' }),
    };
  }

  describe('handleAction', () => {
    it('should persist approval decisions with the client action idempotency key', async () => {
      const { handler, conversationService } = makeHandler();

      await handler.handleAction(
        'agent1',
        config as any,
        makeActionThread() as any,
        { id: 'tool-approval:approve:tc1', value: 'Approve once' } as any,
        'user1',
        { idempotencyKey: 'idem_abcdefghijkl' }
      );

      expect(conversationService.persistToolApprovalDecision.calledOnce).to.equal(true);
      expect(conversationService.persistToolApprovalDecision.firstCall.args[0].identifier).to.equal(
        'idem_abcdefghijkl'
      );
    });

    it('should persist non-approval actions with the client idempotency key', async () => {
      const { handler, conversationService } = makeHandler();

      await handler.handleAction(
        'agent1',
        config as any,
        makeActionThread() as any,
        { id: 'topic-billing', value: 'yes' } as any,
        'user1',
        { idempotencyKey: 'idem_abcdefghijkl' }
      );

      expect(conversationService.persistInboundActionAccept.calledOnce).to.equal(true);
      expect(conversationService.persistInboundActionAccept.firstCall.args[0]).to.include({
        identifier: 'idem_abcdefghijkl',
        actionId: 'topic-billing',
      });
      expect(conversationService.persistToolApprovalDecision.called).to.equal(false);
    });

    it('should skip bridge dispatch for link-button actions', async () => {
      const { handler, bridgeExecutor } = makeHandler();
      const thread = makeActionThread();
      const action = { id: 'link-https://access.stripe.com/mcp/oauth2/authorize', value: undefined };

      await handler.handleAction('agent1', config as any, thread as any, action as any, 'user1');

      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('should skip bridge dispatch for managed agents on non-link actions', async () => {
      const { handler, bridgeExecutor } = makeHandler({
        agentFindOne: sinon.stub().resolves({
          _id: 'agent1',
          runtime: 'managed',
          managedRuntime: { providerId: 'anthropic', _integrationId: 'int1', externalAgentId: 'ext1' },
        }),
      });
      const thread = makeActionThread();
      const action = { id: 'custom-action', value: 'yes' };

      await handler.handleAction('agent1', config as any, thread as any, action as any, 'user1');

      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('should forward self-hosted agent actions to the bridge', async () => {
      const { handler, bridgeExecutor } = makeHandler();
      const thread = makeActionThread();
      const action = { id: 'ack', value: undefined };

      await handler.handleAction('agent1', config as any, thread as any, action as any, 'user1');

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_ACTION);
      expect(bridgeExecutor.execute.firstCall.args[0].action).to.deep.equal(action);
    });

    it('should dispatch ON_ACTION with humanResponse when a conversation HITL action settles', async () => {
      const settled = {
        identifier: 'hi_1',
        requestId: 'hr_1',
        kind: HumanInteractionKindEnum.APPROVE,
        status: HumanInteractionStatusEnum.APPROVED,
        response: { optionId: 'approve' },
      };
      const action = { id: 'human:hi_1:approve', value: undefined };
      const { handler, bridgeExecutor, humanInteractionInbound } = makeHandler();
      humanInteractionInbound.tryHandleAction.resolves({ outcome: 'settled', settled });

      await handler.handleAction('agent1', config as any, makeActionThread() as any, action as any, 'user1');

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_ACTION);
      expect(bridgeExecutor.execute.firstCall.args[0].action).to.deep.equal(action);
      expect(bridgeExecutor.execute.firstCall.args[0].humanResponse).to.deep.include({
        requestId: 'hr_1',
        interactionId: 'hi_1',
        kind: HumanInteractionKindEnum.APPROVE,
        status: HumanInteractionStatusEnum.APPROVED,
        expired: false,
      });
    });

    it('should dispatch ON_ACTION with humanResponse.expired when a conversation HITL action timed out', async () => {
      const settled = {
        identifier: 'hi_1',
        requestId: 'hr_1',
        kind: HumanInteractionKindEnum.APPROVE,
        status: HumanInteractionStatusEnum.EXPIRED,
      };
      const action = { id: 'human:hi_1:approve', value: undefined };
      const { handler, bridgeExecutor, humanInteractionInbound } = makeHandler();
      humanInteractionInbound.tryHandleAction.resolves({ outcome: 'settled', settled });

      await handler.handleAction('agent1', config as any, makeActionThread() as any, action as any, 'user1');

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_ACTION);
      expect(bridgeExecutor.execute.firstCall.args[0].action).to.deep.equal(action);
      expect(bridgeExecutor.execute.firstCall.args[0].humanResponse).to.deep.include({
        expired: true,
        status: HumanInteractionStatusEnum.EXPIRED,
      });
    });

    it('should not double-record the verdict when a HITL tool-approval interaction settles the click', async () => {
      const settled = {
        identifier: 'hi_1',
        requestId: 'tool_approval:apr_1',
        kind: HumanInteractionKindEnum.APPROVE,
        status: HumanInteractionStatusEnum.APPROVED,
        response: { optionId: 'approve' },
      };
      const action = { id: 'tool-approval:approve:apr_1', value: undefined };
      const { handler, conversationService, humanInteractionInbound } = makeHandler();
      humanInteractionInbound.tryHandleAction.resolves({ outcome: 'settled', settled });

      await handler.handleAction('agent1', config as any, makeActionThread() as any, action as any, 'user1');

      expect(conversationService.persistToolApprovalDecision.called).to.equal(false);
    });

    it('should skip conversation HITL inbound for human_relay actions', async () => {
      const { handler, humanInteractionInbound, humanRelayRuntime, bridgeExecutor } = makeHandler({
        agentFindOne: sinon.stub().resolves({ _id: 'agent1', runtime: 'human_relay' }),
      });

      await handler.handleAction(
        'agent1',
        config as any,
        makeActionThread() as any,
        { id: 'human:hi_1:approve', value: undefined } as any,
        'user1'
      );

      expect(humanInteractionInbound.tryHandleAction.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
      expect(humanRelayRuntime.dispatch.calledOnce).to.equal(true);
    });

    it('should drop a click from someone who is not a contact when an Agent Inbox agent takes contacts only', async () => {
      const { handler, conversationService, humanRelayRuntime } = makeHandler({
        agentFindOne: sinon.stub().resolves({ _id: 'agent1', runtime: 'human_relay' }),
      });

      await handler.handleAction(
        'agent1',
        { ...config, isHumanRelay: true, inboxReach: 'contacts' } as any,
        makeActionThread() as any,
        { id: 'human:hi_1:approve', value: undefined } as any,
        'user1'
      );

      expect(conversationService.createOrGetConversation.called).to.equal(false);
      expect(humanRelayRuntime.dispatch.called).to.equal(false);
    });

    it('should hydrate workflow origin when an action is the first interaction on the thread', async () => {
      const { handler, conversationService, workflowOriginService, bridgeExecutor } = makeHandler(
        makeResolvedSubscriberOverrides()
      );
      const origin = {
        _id: 'msg1',
        _notificationId: 'notif1',
        templateIdentifier: 'order-alerts',
        identifier: 'thread1:1777837477.371619',
      };
      const snapshot = makeOriginSnapshot();

      conversationService.findByPlatformThread.resolves(null);
      workflowOriginService.resolve.resolves({ origin, notificationId: 'notif1' });
      workflowOriginService.resolveForTurn.resolves(snapshot);

      await handler.handleAction(
        'agent1',
        config as any,
        makeActionThread() as any,
        { id: 'ack', value: undefined } as any,
        'user1'
      );

      expect(workflowOriginService.resolveForTurn.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.firstCall.args[0].resolution.origin).to.equal(origin);
      // The origin must reach history before the runtime reads the conversation.
      expect(workflowOriginService.resolveForTurn.calledBefore(bridgeExecutor.execute)).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].workflowOrigin).to.deep.equal(snapshot);
    });

    it('should use the clicked Slack message timestamp when resolving an action-only thread', async () => {
      const { handler, conversationService, workflowOriginService, bridgeExecutor } = makeHandler(
        makeResolvedSubscriberOverrides()
      );
      const platformThreadId = 'slack:D123:1777837477.371619';
      const origin = {
        _id: 'msg1',
        _notificationId: 'notif1',
        identifier: 'D123:1777837477.371619',
      };

      conversationService.findByPlatformThread.resolves(null);
      workflowOriginService.resolve.resolves({ origin, notificationId: 'notif1' });
      workflowOriginService.resolveForTurn.resolves(makeOriginSnapshot());

      await handler.handleAction(
        'agent1',
        config as any,
        makeSlackDmThread() as any,
        { id: 'ack', sourceMessageId: '1777837477.371619' } as any,
        'user1'
      );

      expect(conversationService.findByPlatformThread.firstCall.args[4]).to.equal(platformThreadId);
      expect(workflowOriginService.resolve.firstCall.args[0].platformThreadId).to.equal(platformThreadId);
      expect(conversationService.createOrGetConversation.firstCall.args[0].platformThreadId).to.equal(platformThreadId);
      expect(workflowOriginService.resolveForTurn.firstCall.args[0].platformThreadId).to.equal(platformThreadId);
      expect(bridgeExecutor.execute.firstCall.args[0].platformContext.threadId).to.equal(platformThreadId);
    });

    it('should still hydrate workflow origin when a link-button click is the first-ever interaction on a seeded thread', async () => {
      const { handler, conversationService, workflowOriginService } = makeHandler(makeResolvedSubscriberOverrides());

      // Regression: create + hydrate must be atomic. A link-button click swallowed
      // right after conversation creation must not skip the one-shot hydration —
      // otherwise `_notificationId` gets stamped with no origin content ever written,
      // permanently blocking every later retry.
      conversationService.findByPlatformThread.resolves(null);
      workflowOriginService.resolve.resolves({
        origin: { _id: 'msg1', _notificationId: 'notif1' },
        notificationId: 'notif1',
      });
      workflowOriginService.resolveForTurn.resolves(makeOriginSnapshot({ platformMessageId: 'p1' }));

      await handler.handleAction(
        'agent1',
        config as any,
        makeActionThread() as any,
        { id: 'link-https://novu.co/pricing', value: undefined } as any,
        'user1'
      );

      expect(conversationService.createOrGetConversation.firstCall.args[0].notificationId).to.equal('notif1');
      expect(workflowOriginService.resolveForTurn.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.firstCall.args[0].resolution).to.include({
        notificationId: 'notif1',
      });
    });
  });

  describe('handleReaction', () => {
    it('should reuse stored source message attachments from history', async () => {
      const { handler, attachmentStorage, bridgeExecutor } = makeHandler({
        history: [
          {
            platformMessageId: 'source-msg',
            richContent: {
              attachments: [
                {
                  type: 'image',
                  name: 'image.png',
                  mimeType: 'image/png',
                  size: 123,
                  storageKey: 'org1/env1/agents/conversation1/source-msg/0-image.png',
                },
              ],
            },
          },
        ],
      });

      await handler.handleReaction('agent1', config as any, makeReactionEvent() as any);

      expect(attachmentStorage.storeInbound.called).to.equal(false);
      const params = bridgeExecutor.execute.firstCall.args[0];
      expect(params.event).to.equal(AgentEventEnum.ON_REACTION);
      expect(params.reaction.sourceMessageStoredAttachments).to.deep.equal([
        {
          type: 'image',
          name: 'image.png',
          mimeType: 'image/png',
          size: 123,
          storageKey: 'org1/env1/agents/conversation1/source-msg/0-image.png',
          url: undefined,
        },
      ]);
    });

    it('should store source message attachments when history has no stored metadata', async () => {
      const storedAttachments = [
        {
          type: 'image',
          name: 'image.png',
          mimeType: 'image/png',
          size: 123,
          storageKey: 'org1/env1/agents/conversation1/source-msg/0-image.png',
          url: 'https://signed/read',
        },
      ];
      const { handler, attachmentStorage, bridgeExecutor } = makeHandler({ storedAttachments });

      await handler.handleReaction('agent1', config as any, makeReactionEvent() as any);

      expect(attachmentStorage.storeInbound.calledOnce).to.equal(true);
      expect(attachmentStorage.storeInbound.firstCall.args[1].platformMessageId).to.equal('source-msg');
      const params = bridgeExecutor.execute.firstCall.args[0];
      expect(params.reaction.sourceMessageStoredAttachments).to.deep.equal(storedAttachments);
    });

    it('attaches the workflow origin to the ON_REACTION turn', async () => {
      const snapshot = makeOriginSnapshot();
      const { handler, bridgeExecutor, workflowOriginService } = makeHandler();
      workflowOriginService.resolveForTurn.resolves(snapshot);

      await handler.handleReaction('agent1', config as any, makeReactionEvent() as any);

      expect(workflowOriginService.resolve.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.calledOnce).to.equal(true);
      expect(workflowOriginService.resolveForTurn.firstCall.args[0].resolution).to.equal(null);
      const params = bridgeExecutor.execute.firstCall.args[0];
      expect(params.event).to.equal(AgentEventEnum.ON_REACTION);
      expect(params.workflowOrigin).to.deep.equal(snapshot);
    });

    it('dispatches reactions in a mention-only room without applying the reply-policy gate', async () => {
      const { handler, bridgeExecutor } = makeHandler();
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handleReaction('agent1', mentionOnlyConfig as any, makeReactionEvent() as any);

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_REACTION);
    });
  });

  describe('handleMessageUpdated', () => {
    it('appends an edit and dispatches ON_MESSAGE_UPDATED with previousMessage', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      const previousMessage = {
        id: 'msg-1',
        text: 'where is order 1234?',
        author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
      };
      const message = {
        ...previousMessage,
        text: 'where is order 4321?',
        raw: {},
      };

      await handler.handleMessageUpdated(
        'agent1',
        config as any,
        { id: 'thread1', isDM: true } as any,
        message as any,
        previousMessage as any
      );

      expect(conversationService.updateInboundMessage.calledOnce).to.equal(true);
      expect(conversationService.updateInboundMessage.firstCall.args[0]).to.include({
        conversationId: conversation._id,
        platformMessageId: 'msg-1',
        content: 'where is order 4321?',
      });
      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      const params = bridgeExecutor.execute.firstCall.args[0];
      expect(params.event).to.equal(AgentEventEnum.ON_MESSAGE_UPDATED);
      expect(params.message.text).to.equal('where is order 4321?');
      expect(params.previousMessage.text).to.equal('where is order 1234?');
    });

    it('persists an edit but skips dispatch when the plan gate blocks', async () => {
      const { handler, conversationService, bridgeExecutor, planLimitGate } = makeHandler();
      planLimitGate.maybeBlock.resolves(true);

      await handler.handleMessageUpdated(
        'agent1',
        config as any,
        { id: 'thread1', isDM: true } as any,
        {
          id: 'msg-1',
          text: 'where is order 4321?',
          author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
          raw: {},
        } as any
      );

      expect(conversationService.updateInboundMessage.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('persists an unmentioned edit in a mention-only room but skips dispatch', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handleMessageUpdated(
        'agent1',
        mentionOnlyConfig as any,
        { id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false } as any,
        {
          id: 'msg-1',
          text: 'deploy is at 5pm',
          author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
          isMention: false,
          raw: {},
        } as any
      );

      expect(conversationService.updateInboundMessage.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('dispatches an edit that mentions the agent in a mention-only room', async () => {
      const { handler, bridgeExecutor } = makeHandler();
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handleMessageUpdated(
        'agent1',
        mentionOnlyConfig as any,
        { id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false } as any,
        {
          id: 'msg-1',
          text: '@bot deploy is at 5pm',
          author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
          isMention: true,
          raw: {},
        } as any
      );

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_MESSAGE_UPDATED);
    });

    it('skips persisting and dispatching an edit of a bot-authored message without throwing', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();

      await handler.handleMessageUpdated(
        'agent1',
        config as any,
        { id: 'thread1', isDM: true } as any,
        {
          id: 'msg-1',
          text: 'streamed reply',
          author: { userId: 'bot1', fullName: 'Bot', userName: 'bot', isBot: true },
          raw: {},
        } as any
      );

      expect(conversationService.updateInboundMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });
  });

  describe('handleMessageDeleted', () => {
    it('appends a delete tombstone and dispatches ON_MESSAGE_DELETED', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler({
        history: [
          { platformMessageId: 'msg-1', content: 'where is order 1234?', senderId: 'user1', senderName: 'Ada' },
        ],
      });

      await handler.handleMessageDeleted(
        'agent1',
        config as any,
        {
          messageId: 'msg-1',
          threadId: 'thread1',
          channelId: 'C1',
          previousMessage: {
            id: 'msg-1',
            text: 'where is order 1234?',
            author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
          },
          raw: {},
        } as any
      );

      expect(conversationService.deleteInboundMessage.calledOnce).to.equal(true);
      expect(conversationService.deleteInboundMessage.firstCall.args[0]).to.include({
        conversationId: conversation._id,
        platformMessageId: 'msg-1',
        content: 'where is order 1234?',
      });
      const params = bridgeExecutor.execute.firstCall.args[0];
      expect(params.event).to.equal(AgentEventEnum.ON_MESSAGE_DELETED);
      expect(params.message.id).to.equal('msg-1');
      expect(params.message.text).to.equal('where is order 1234?');
    });

    it('persists a delete in a mention-only shared room but skips dispatch', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      conversationService.findByPlatformThread.resolves({ ...conversation, isDirectMessage: false });
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handleMessageDeleted(
        'agent1',
        mentionOnlyConfig as any,
        {
          messageId: 'msg-1',
          threadId: 'slack:C1:root-ts',
          channelId: 'slack:C1',
          previousMessage: {
            id: 'msg-1',
            text: 'deploy is at 3pm',
            author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
          },
          raw: {},
        } as any
      );

      expect(conversationService.deleteInboundMessage.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('skips a delete without a previous message in a mention-only room even when the stored row exists', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler({
        history: [{ platformMessageId: 'msg-1', content: '@bot deploy is at 3pm', senderId: 'user1' }],
      });
      conversationService.findByPlatformThread.resolves({ ...conversation, isDirectMessage: false });
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handleMessageDeleted(
        'agent1',
        mentionOnlyConfig as any,
        { messageId: 'msg-1', threadId: 'slack:C1:root-ts', channelId: 'slack:C1', raw: {} } as any
      );

      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('dispatches a delete in a mention-only direct message', async () => {
      const { handler, conversationService, bridgeExecutor } = makeHandler();
      conversationService.findByPlatformThread.resolves({ ...conversation, isDirectMessage: true });
      const mentionOnlyConfig = { ...config, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

      await handler.handleMessageDeleted(
        'agent1',
        mentionOnlyConfig as any,
        {
          messageId: 'msg-1',
          threadId: 'slack:D1:',
          channelId: 'slack:D1',
          previousMessage: {
            id: 'msg-1',
            text: 'deploy is at 3pm',
            author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
          },
          raw: {},
        } as any
      );

      expect(bridgeExecutor.execute.calledOnce).to.equal(true);
      expect(bridgeExecutor.execute.firstCall.args[0].event).to.equal(AgentEventEnum.ON_MESSAGE_DELETED);
    });
  });

  describe('edits, deletes and reactions on an Agent Inbox agent open to contacts only', () => {
    const contactsOnly = { ...config, isHumanRelay: true, inboxReach: 'contacts' };
    const author = { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false };

    async function editDeleteAndReact(handler: AgentInboundHandler) {
      await handler.handleMessageUpdated(
        'agent1',
        contactsOnly as any,
        { id: 'thread1', isDM: true } as any,
        { id: 'msg-1', text: 'replaced text', author, raw: {} } as any
      );
      await handler.handleMessageDeleted(
        'agent1',
        contactsOnly as any,
        {
          messageId: 'msg-1',
          threadId: 'thread1',
          channelId: 'C1',
          previousMessage: { id: 'msg-1', text: 'hello', author },
          raw: {},
        } as any
      );
      await handler.handleReaction('agent1', contactsOnly as any, { ...makeReactionEvent(), user: author } as any);
    }

    it('keeps someone who is not a contact from changing what the inbox holds', async () => {
      const { handler, conversationService, bridgeExecutor, humanRelayRuntime } = makeHandler();

      await editDeleteAndReact(handler);

      expect(conversationService.updateInboundMessage.called).to.equal(false);
      expect(conversationService.deleteInboundMessage.called).to.equal(false);
      expect(conversationService.persistInboundReaction.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
      expect(humanRelayRuntime.dispatch.called).to.equal(false);
    });

    it('keeps out a subscriber an agent made up for an unknown sender', async () => {
      const { handler, conversationService } = makeHandler({
        subscriberResolve: sinon.stub().resolves('stranger1'),
        subscriberFindById: sinon.stub().resolves({
          _id: 'subscriber-mongo-2',
          subscriberId: 'stranger1',
          data: { [AGENT_PROVISION_DATA_KEYS.source]: AGENT_PLATFORM_PROVISION_SOURCE },
        }),
      });

      await editDeleteAndReact(handler);

      expect(conversationService.updateInboundMessage.called).to.equal(false);
      expect(conversationService.deleteInboundMessage.called).to.equal(false);
      expect(conversationService.persistInboundReaction.called).to.equal(false);
    });

    it('still takes them from a contact', async () => {
      const { handler, conversationService } = makeHandler(makeResolvedSubscriberOverrides('ada'));

      await editDeleteAndReact(handler);

      expect(conversationService.updateInboundMessage.calledOnce).to.equal(true);
      expect(conversationService.deleteInboundMessage.calledOnce).to.equal(true);
      expect(conversationService.findSourceActivity.called).to.equal(true);
    });

    function deleteWithoutAuthor(handler: AgentInboundHandler) {
      return handler.handleMessageDeleted(
        'agent1',
        contactsOnly as any,
        { messageId: 'msg-1', threadId: 'thread1', channelId: 'C1', raw: {} } as any
      );
    }

    it('takes a delete with no author on the event from a contact, as the stored message names them', async () => {
      const { handler, conversationService } = makeHandler({
        history: [
          {
            platformMessageId: 'msg-1',
            content: 'hello',
            senderType: ConversationActivitySenderTypeEnum.SUBSCRIBER,
            senderId: 'ada',
          },
        ],
        subscriberFindById: sinon.stub().resolves({ _id: 'subscriber-mongo-1', subscriberId: 'ada' }),
      });

      await deleteWithoutAuthor(handler);

      expect(conversationService.deleteInboundMessage.calledOnce).to.equal(true);
    });

    it('drops a delete with no author on the event when the stored message came from a stranger', async () => {
      const { handler, conversationService } = makeHandler({
        history: [
          {
            platformMessageId: 'msg-1',
            content: 'hello',
            senderType: ConversationActivitySenderTypeEnum.PLATFORM_USER,
            senderId: 'slack:user1',
          },
        ],
      });

      await deleteWithoutAuthor(handler);

      expect(conversationService.deleteInboundMessage.called).to.equal(false);
    });
  });

  describe('rule-mode admission', () => {
    const denyRuleConfig = {
      ...config,
      subscriberAccess: AgentSubscriberAccessEnum.RULE,
      accessRule: { '==': [{ var: 'subscriber.data.tier' }, 'gold'] },
    };

    function makeMentionOnlyThread() {
      return {
        id: 'slack:C1:root-ts',
        channelId: 'slack:C1',
        isDM: false,
        toJSON: () => ({ id: 'slack:C1:root-ts', channelId: 'slack:C1', isDM: false }),
        startTyping: sinon.stub().resolves(undefined),
        post: sinon.stub().resolves({ id: 'reply', threadId: 'slack:C1:root-ts' }),
        subscribe: sinon.stub().resolves(undefined),
        unsubscribe: sinon.stub().resolves(undefined),
      };
    }

    it('does not run approval, HITL, or dispatch when rule mode denies ON_MESSAGE', async () => {
      const { handler, replyApprovalInterceptor, humanInteractionInbound, bridgeExecutor } = makeHandler({
        ...makeResolvedSubscriberOverrides('sub1'),
        subscriberFindById: sinon.stub().resolves({
          _id: 'subscriber-mongo-1',
          subscriberId: 'sub1',
          data: { tier: 'silver' },
        }),
      });

      await handler.handle(
        'agent1',
        denyRuleConfig as any,
        { id: 'thread1', channelId: 'C1', isDM: true, post: sinon.stub().resolves({ id: 'r1' }) } as any,
        {
          id: 'msg-1',
          text: 'hello',
          author: { userId: 'U1', fullName: 'Ada', isBot: false },
          isMention: true,
          attachments: [],
        } as any,
        AgentEventEnum.ON_MESSAGE
      );

      expect(replyApprovalInterceptor.tryHandleAsApprovalReply.called).to.equal(false);
      expect(humanInteractionInbound.tryHandleMessage.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    for (const { isMention, refuses } of [
      { isMention: true, refuses: true },
      { isMention: false, refuses: false },
    ]) {
      it(`${refuses ? 'refuses' : 'stays silent on'} a denied ${isMention ? 'mention' : 'unmentioned answer to a pending ask'} in a shared thread`, async () => {
        const { handler, outboundGateway, humanInteractionInbound } = makeHandler({
          ...makeResolvedSubscriberOverrides('sub1'),
          subscriberFindById: sinon.stub().resolves({
            _id: 'subscriber-mongo-1',
            subscriberId: 'sub1',
            data: { tier: 'silver' },
          }),
        });
        humanInteractionInbound.hasPendingConversationAsk.resolves(true);
        const mentionOnlyConfig = { ...denyRuleConfig, replyPolicy: AgentReplyPolicyEnum.MENTION_ONLY };

        await handler.handle(
          'agent1',
          mentionOnlyConfig as any,
          makeMentionOnlyThread() as any,
          {
            id: 'msg-1',
            text: 'side chat',
            author: { userId: 'U1', fullName: 'Ada', isBot: false },
            isMention,
            attachments: [],
          } as any,
          AgentEventEnum.ON_MESSAGE
        );

        expect(humanInteractionInbound.tryHandleMessage.called).to.equal(false);
        expect(outboundGateway.replyOnThread.called).to.equal(refuses);
      });
    }

    it('does not record action accept or dispatch when rule mode denies ON_ACTION', async () => {
      const { handler, conversationService, bridgeExecutor, humanInteractionInbound } = makeHandler({
        ...makeResolvedSubscriberOverrides('sub1'),
        subscriberFindById: sinon.stub().resolves({
          _id: 'subscriber-mongo-1',
          subscriberId: 'sub1',
          data: { tier: 'silver' },
        }),
      });

      await handler.handleAction(
        'agent1',
        denyRuleConfig as any,
        makeActionThread() as any,
        { id: 'topic-billing', value: 'yes' } as any,
        'user1'
      );

      expect(conversationService.persistInboundActionAccept.called).to.equal(false);
      expect(humanInteractionInbound.tryHandleAction.called).to.equal(false);
      expect(bridgeExecutor.execute.called).to.equal(false);
    });

    it('does not dispatch or reply to ON_MESSAGE_DELETED when rule mode denies the delete', async () => {
      const { handler, bridgeExecutor, outboundGateway } = makeHandler({
        history: [{ platformMessageId: 'msg-1', content: 'secret', senderId: 'sub1' }],
        subscriberFindById: sinon.stub().resolves({
          _id: 'subscriber-mongo-1',
          subscriberId: 'sub1',
          data: { tier: 'silver' },
        }),
      });

      await handler.handleMessageDeleted(
        'agent1',
        denyRuleConfig as any,
        {
          messageId: 'msg-1',
          threadId: 'thread1',
          channelId: 'C1',
          previousMessage: {
            id: 'msg-1',
            text: 'secret',
            author: { userId: 'user1', fullName: 'Ada', userName: 'ada', isBot: false },
          },
          raw: {},
        } as any
      );

      expect(bridgeExecutor.execute.called).to.equal(false);
      expect(outboundGateway.replyOnThread.called).to.equal(false);
    });
  });
});
