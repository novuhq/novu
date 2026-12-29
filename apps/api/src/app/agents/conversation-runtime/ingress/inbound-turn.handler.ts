import { Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { AnalyticsService, FeatureFlagsService, PinoLogger } from '@novu/application-generic';
import { isValidActionIdempotencyKey, type WebChatRawMessage } from '@novu/chat-adapter-web-chat';
import {
  AgentIntegrationRepository,
  AgentRepository,
  ChannelEndpointRepository,
  ConversationActivityEntity,
  ConversationActivitySenderTypeEnum,
  ConversationEntity,
  type ConversationParticipant,
  ConversationParticipantTypeEnum,
  SubscriberRepository,
} from '@novu/dal';
import type { AgentAction } from '@novu/framework';
import { parseApprovalActionId } from '@novu/framework/internal';
import {
  AGENT_REPLY_METADATA_KEYS,
  AgentReplyPolicyEnum,
  AgentSubscriberAccessEnum,
  ENDPOINT_TYPES,
  isDashboardWebChatSubscriberId,
} from '@novu/shared';
import type { CardElement, EmojiValue, Message, MessageContext, MessageDeletedEvent, Thread } from 'chat';
import { ConnectClaimTokenService } from '../../../connect/services/connect-claim-token.service';
import { parsePositiveIntEnv } from '../../../keyless/keyless-abuse.constants';
import { KeylessAbuseGuardService } from '../../../keyless/keyless-abuse-guard.service';
import { KeylessEmailGateService, keylessEmailClaimCtaKey } from '../../../keyless/keyless-email-gate.service';
import { buildConnectClaimUrl, buildKeylessSignupCard } from '../../../keyless/keyless-signup.helpers';
import { LinkTelegramChatToSubscriberCommand } from '../../../telegram-linking/link-telegram-chat-to-subscriber/link-telegram-chat-to-subscriber.command';
import { LinkTelegramChatToSubscriber } from '../../../telegram-linking/link-telegram-chat-to-subscriber/link-telegram-chat-to-subscriber.usecase';
import { agentTelegramLinkScope } from '../../../telegram-linking/telegram-link-scope';
import { TelegramStartCodeService } from '../../../telegram-linking/telegram-start-code.service';
import { AgentConfigResolver, ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { ContactHandleService } from '../../human-relay/contact-handle.service';
import { HumanConversationInboundInterceptor } from '../../human-relay/human-conversation-inbound.interceptor';
import { WhatsAppBindInbound } from '../../human-relay/whatsapp-bind-inbound.service';
import { WhatsAppHeldRelease } from '../../human-relay/whatsapp-held-release.service';
import {
  trackAgentInboundAction,
  trackAgentInboundMessage,
  trackAgentInboundReaction,
  trackAgentIntegrationFirstWebhook,
} from '../../shared/analytics/agent-analytics';
import { AgentEventEnum } from '../../shared/enums/agent-event.enum';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { captureAgentException, captureAgentWarning } from '../../shared/errors/capture-agent-sentry';
import { parseToolApprovalActionId } from '../../shared/tool-approval/action-id';
import { parseApprovalReplyVerdict } from '../../shared/tool-approval/reply-based-approval';
import { getResolvedSubscriberId, type SubscriberResolution } from '../../shared/types/subscriber-resolution';
import { agentLinkAwaitingInboundConnectionFilter } from '../../shared/util/agent-inbound-connection';
import { buildMentionRequiredNoticeReply } from '../../shared/util/agent-inbound-replies';
import { isValidEmailForLookup, normalizeEmailForLookup } from '../../shared/util/email-normalization';
import { extractMsTeamsTenantId } from '../../shared/util/msteams-activity';
import { type AutoProvisionPlatform, shouldAutoProvisionInbound } from '../../shared/util/platform-endpoint-config';
import { asRecord } from '../../shared/util/raw-record';
import { inboundWorkspaceIdOf } from '../../shared/util/slack-event-workspace';
import { decideInboundAccess, type InboundAccess, type InboundSender, replyToRefusal } from '../access/inbound-access';
import { InboundAckService } from '../ack/inbound-ack.service';
import { AgentAttachmentStorage, type StoredAttachment } from '../conversation/agent-attachment-storage.service';
import { AgentConversationService, getInboundActivityPreview } from '../conversation/agent-conversation.service';
import {
  AgentSubscriberResolver,
  ConnectOrgSubscriberCapExceededError,
  isAgentProvisionedSubscriber,
} from '../conversation/agent-subscriber-resolver.service';
import { OutboundGateway } from '../egress/outbound.gateway';
import { PlatformEventIngress } from '../platform-events/platform-event.ingress';
import type { AgentRuntime } from '../runtime/agent-runtime.port';
import type { BridgeReaction } from '../runtime/bridge-executor.service';
import type { ConversationTurn } from '../runtime/conversation-turn';
import { applyPlatformThreadIdToThread } from '../runtime/platform-thread.util';
import { RuntimeResolver } from '../runtime/runtime-resolver.service';
import { alignedEmailChecks } from './email-sender-alignment';
import { parseEmailThreadAddress } from './email-thread-id';
import { InboundDispatcher } from './inbound.dispatcher';
import { InboundConnectionContextResolver } from './inbound-connection-context.resolver';
import { isLinkButtonActionId, PlanLimitGateService } from './plan-limit-gate.service';
import { getActionPlatformThreadId, getInboundPlatformThreadId, isNestedSharedThread } from './platform-thread-id';
import { ReplyApprovalInterceptor } from './reply-approval-interceptor.service';
import {
  checkAgentMention,
  conversationHasSmartMentionRequired,
  conversationThreadSubscribed,
  countHumanParticipants,
  countOtherAgentParticipants,
  detectSmartExclusiveThreadEnded,
  type ExplicitMentionContext,
  followsNestedThreadWithoutMention,
  messageContainsUserMention,
  requiresExplicitMention,
} from './requires-explicit-mention';
import { seedSlackThreadHistory } from './seed-slack-thread-history';
import { WorkflowOriginService } from './workflow-origin.service';

/**
 * `/start <payload>` is Telegram's deep-link mechanism. Telegram delivers it as
 * a regular message whose text is exactly `/start ` followed by the URL-decoded
 * payload (max 64 base64url characters per the API). We only treat the message
 * as a subscriber-link request when it has a non-empty payload.
 */
const TELEGRAM_START_COMMAND = /^\/start(?:@[\w_]+)?\s+(\S+)\s*$/;

function extractTelegramStartToken(text: string | undefined): string | null {
  if (!text) return null;
  const match = TELEGRAM_START_COMMAND.exec(text.trim());
  return match ? match[1] : null;
}

function extractTelegramChatId(thread: Thread): string | null {
  const raw = thread.channelId;
  if (!raw) return null;
  // chat-sdk Telegram adapter exposes `chat.id` as the bare numeric id (string).
  // For safety against an upstream change to a namespaced form, peel off any
  // `telegram:` prefix before persistence so the value we store matches what
  // `TelegramChatProvider.sendMessage` will POST to the bot API.
  return raw.startsWith('telegram:') ? raw.slice('telegram:'.length) : raw;
}

const SUBSCRIBER_LINK_SUCCESS_REPLY = "You're connected. Notifications from this agent will now reach you here.";
const SUBSCRIBER_LINK_DUPLICATE_REPLY =
  'This chat is already connected to your account — no changes needed. Send any message to try the agent out.';
const SUBSCRIBER_LINK_INVALID_REPLY =
  "This connection link isn't valid. Ask whoever sent it for a new one and try again.";
const SUBSCRIBER_LINK_EXPIRED_REPLY =
  'This connection link has expired. Ask whoever sent it for a new one and try again.';
const SUBSCRIBER_LINK_WRONG_BOT_REPLY =
  "This connection link wasn't issued for this bot. Open the link again (or ask for a new one) and make sure you're messaging the same bot.";

const NOVU_PRICING_URL = 'https://novu.co/pricing';

const KEYLESS_DEMO_REPLY_CAP = parsePositiveIntEnv(process.env.KEYLESS_DEMO_REPLY_CAP, 3);

/**
 * Workspace-label copy keyed by every platform in `AUTO_PROVISION_PLATFORMS`.
 * Adding a future auto-provision platform without a label here fails the
 * type check at the map literal — exactly where you want the reminder.
 */
const CAPACITY_PLATFORM_LABELS: Record<AutoProvisionPlatform, string> = {
  [AgentPlatformEnum.SLACK]: 'Slack workspace',
  [AgentPlatformEnum.TEAMS]: 'Teams workspace',
  [AgentPlatformEnum.TELEGRAM]: 'Telegram chat',
};

function buildCapacityReachedCard(platform: AutoProvisionPlatform): CardElement {
  return {
    type: 'card',
    children: [
      {
        type: 'text',
        content: `This ${CAPACITY_PLATFORM_LABELS[platform]} has reached the agent capacity included with your current Novu plan. Ask your workspace admin to invite you, or upgrade to a higher tier to keep this agent available to new teammates.`,
      },
      { type: 'divider' },
      {
        type: 'actions',
        children: [
          {
            type: 'link-button',
            label: 'View Novu pricing',
            url: NOVU_PRICING_URL,
            style: 'primary',
          },
        ],
      },
    ],
  };
}

/**
 * Chat SDK burst locks are scoped to the thread/channel, not the author (see
 * `getLockKey`), so a burst can hold messages from different senders — multiple
 * participants in a subscribed Slack/Teams thread, or anyone in a Telegram/WhatsApp
 * group (channel-scoped lock by default). Subscriber resolution, tool-approval actor
 * identity, and persistence all key off the latest message's author, so a different
 * author's text/attachments must never be folded in — that would let one participant's
 * message run under another's identity and permissions.
 *
 * A lone whole-message reply verdict (e.g. "yes") is also kept as-is rather than
 * folded: `parseApprovalReplyVerdict` only recognizes an exact match, so combining it
 * with adjacent text would silently drop a pending tool approval.
 */
function foldInboundBurst(message: Message, messageContext?: MessageContext): void {
  if (!messageContext?.skipped?.length) {
    return;
  }

  const sameAuthor = messageContext.skipped.filter((item) => item.author.userId === message.author.userId);
  if (sameAuthor.length === 0) {
    return;
  }

  const burst = [...sameAuthor, message];
  const verdict = burst.find((item) => parseApprovalReplyVerdict(item.text) !== null);
  if (verdict) {
    message.text = verdict.text;
    message.formatted = verdict.formatted;

    return;
  }

  // `formatted` folds from the same items as `text`: the bridge renders it as `message.markdown`.
  const withText = burst.filter((item) => (item.text ?? '').trim().length > 0);
  message.text = withText.map((item) => item.text).join('\n\n');
  message.formatted = { type: 'root', children: withText.flatMap((item) => item.formatted?.children ?? []) };
  message.attachments = burst.flatMap((item) => item.attachments ?? []);
}

function resolveInboundFirstMessageText(platform: AgentPlatformEnum, message: Message): string {
  const preview = getInboundActivityPreview(message.text, {
    hasPlatformAttachments: Boolean(message.attachments?.length),
  });

  if (preview.trim().length > 0) {
    return preview;
  }

  if (platform === AgentPlatformEnum.EMAIL) {
    const raw = asRecord(message.raw);
    const subject = typeof raw?.subject === 'string' ? raw.subject.trim() : '';

    if (subject.length > 0) {
      return subject;
    }
  }

  return preview;
}

type InboundEmailSenderCheck = 'verified' | 'verified-without-domains' | 'unauthenticated' | 'unaligned';

/**
 * An inbound email's sender identity is taken from the `From` header, which is
 * trivially spoofable. The upstream inbound-mail service verifies DKIM and SPF
 * and forwards the verdicts on the webhook payload (surfaced on `message.raw`),
 * with the domains they vouch for. The sender is only trusted when both
 * verdicts are `'pass'` and one of those domains is the sender's own: anyone
 * can pass both checks for a domain they own while writing someone else's
 * address in `From`. Anything else — including a missing verdict on an older
 * payload — is treated as unverified so the resolver never maps a spoofed
 * `From` onto a registered subscriber. Fails closed by design.
 *
 * A payload without the domains predates them (queued by an older inbound-mail
 * service, e.g. during a deploy) and keeps the check it had before. The sender
 * can't drop them: only our own services set them. The caller logs each such
 * payload, since a service that stopped forwarding them would land here too.
 */
function checkInboundEmailSender(
  raw: Record<string, unknown> | undefined,
  senderAddress: string
): InboundEmailSenderCheck {
  if (raw?.dkim !== 'pass' || raw?.spf !== 'pass') {
    return 'unauthenticated';
  }

  if (!Array.isArray(raw.dkimDomains)) {
    return 'verified-without-domains';
  }

  const aligned = alignedEmailChecks({
    senderAddress,
    dkimDomains: raw.dkimDomains,
    spfDomain: raw.spfDomain,
    spfPassed: true,
  });

  return aligned.dkim || aligned.spf ? 'verified' : 'unaligned';
}

function mapStoredAttachmentsFromRichContent(richContent?: Record<string, unknown>): StoredAttachment[] {
  const rawAttachments = richContent?.attachments;

  if (!Array.isArray(rawAttachments)) {
    return [];
  }

  return rawAttachments.flatMap((item) => {
    if (!item || typeof item !== 'object') {
      return [];
    }

    const attachment = item as Record<string, unknown>;
    const storageKey = attachment.storageKey;

    if (typeof storageKey !== 'string' || storageKey.length === 0) {
      return [];
    }

    return [
      {
        type: typeof attachment.type === 'string' ? attachment.type : 'file',
        name: typeof attachment.name === 'string' ? attachment.name : undefined,
        mimeType: typeof attachment.mimeType === 'string' ? attachment.mimeType : undefined,
        size: typeof attachment.size === 'number' ? attachment.size : undefined,
        storageKey,
        url: typeof attachment.url === 'string' ? attachment.url : undefined,
      },
    ];
  });
}

/** The address that mailed the agent, or undefined when the thread id is not a usable one. */
function senderAddressFromEmailThread(threadId: string): string | undefined {
  const raw = parseEmailThreadAddress(threadId);
  if (!raw) {
    return undefined;
  }

  const address = normalizeEmailForLookup(raw);

  return isValidEmailForLookup(address) ? address : undefined;
}

function extractStoredAttachments(sourceActivity: ConversationActivityEntity | null): StoredAttachment[] | undefined {
  if (!sourceActivity) {
    return undefined;
  }

  const storedAttachments = mapStoredAttachmentsFromRichContent(sourceActivity.richContent);

  if (!storedAttachments.length) {
    return undefined;
  }

  return storedAttachments;
}

export interface InboundReactionEvent {
  emoji: EmojiValue;
  added: boolean;
  messageId: string;
  message?: Message;
  thread?: Thread;
  user?: { userId: string; fullName?: string; userName?: string; isBot?: boolean | 'unknown' };
  /** Raw platform payload, used to resolve the connect-time context (e.g. Slack `team_id`). */
  raw?: unknown;
}

@Injectable()
export class AgentInboundHandler implements OnModuleInit {
  constructor(
    private readonly logger: PinoLogger,
    private readonly subscriberResolver: AgentSubscriberResolver,
    private readonly conversationService: AgentConversationService,
    private readonly runtimeResolver: RuntimeResolver,
    private readonly inboundDispatcher: InboundDispatcher,
    private readonly outboundGateway: OutboundGateway,
    private readonly agentRepository: AgentRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly subscriberRepository: SubscriberRepository,
    private readonly analyticsService: AnalyticsService,
    private readonly attachmentStorage: AgentAttachmentStorage,
    private readonly startCodeService: TelegramStartCodeService,
    private readonly channelEndpointRepository: ChannelEndpointRepository,
    private readonly linkTelegramChatToSubscriber: LinkTelegramChatToSubscriber,
    private readonly connectClaimTokenService: ConnectClaimTokenService,
    private readonly keylessAbuseGuard: KeylessAbuseGuardService,
    private readonly planLimitGate: PlanLimitGateService,
    private readonly inboundAck: InboundAckService,
    private readonly connectionContextResolver: InboundConnectionContextResolver,
    private readonly replyApprovalInterceptor: ReplyApprovalInterceptor,
    private readonly workflowOriginService: WorkflowOriginService,
    private readonly humanConversationInbound: HumanConversationInboundInterceptor,
    private readonly agentConfigResolver: AgentConfigResolver,
    private readonly keylessEmailGate: KeylessEmailGateService,
    private readonly contactHandles: ContactHandleService,
    private readonly whatsAppBindInbound: WhatsAppBindInbound,
    private readonly whatsAppHeldRelease: WhatsAppHeldRelease,
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly platformEventIngress: PlatformEventIngress
  ) {
    this.logger.setContext(this.constructor.name);
  }

  onModuleInit() {
    this.inboundDispatcher.registerInboundCallbacks({
      onMessage: (agentId, config, thread, message, messageContext) =>
        this.handle(agentId, config, thread, message, AgentEventEnum.ON_MESSAGE, messageContext),
      onUnaddressedMessage: (agentId, config, thread, message, messageContext) =>
        this.handleUnaddressedMessage(agentId, config, thread, message, messageContext),
      onAction: (agentId, config, thread, action, userId, rawEvent) =>
        this.handleAction(agentId, config, thread, action, userId, rawEvent),
      onReaction: (agentId, config, event) => this.handleReaction(agentId, config, event),
      onMessageUpdated: (agentId, config, thread, message, previousMessage) =>
        this.handleMessageUpdated(agentId, config, thread, message, previousMessage),
      onMessageDeleted: (agentId, config, event) => this.handleMessageDeleted(agentId, config, event),
    });
  }

  /**
   * A shared-room message that is not for the agent. It is only forwarded to `onPlatformEvent`, when the integration
   * asks for that: nothing is stored, shown or billed unless the agent's code then calls `ctx.subscribe()`.
   */
  private async handleUnaddressedMessage(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    message: Message,
    messageContext?: MessageContext
  ): Promise<void> {
    if (!this.platformEventIngress.forwardsMessages(config)) {
      return;
    }

    // The SDK can miss a mention when it does not know the bot's user id; that message is for `onMessage`.
    if (messageContainsUserMention(message, config.platform)) {
      const botUserId = await this.resolveMentionBotUserId(config, message);
      if ((await checkAgentMention(message, config.platform, botUserId)).mentioned) {
        message.isMention = true;

        return this.handle(agentId, config, thread, message, AgentEventEnum.ON_MESSAGE, messageContext);
      }
    }

    await this.platformEventIngress.forwardMessages(config, [...(messageContext?.skipped ?? []), message]);
  }

  /** `joinThread`: the agent's code called `ctx.subscribe()`, so it follows this thread from this message on. */
  async handle(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    received: Message,
    event: AgentEventEnum,
    messageContext?: MessageContext,
    { joinThread = false }: { joinThread?: boolean } = {}
  ): Promise<void> {
    if (await this.consumeTelegramStartLink(agentId, config, thread, received, messageContext)) {
      return;
    }

    // A code from a wa.me link binds the sender's WhatsApp number to an Agent Inbox contact, like `/start` above.
    // What they wrote around the code goes on without it.
    const message = await this.whatsAppBindInbound.tryConsume(agentId, config, thread, received, messageContext);
    if (!message) {
      return;
    }

    const burst = [...(messageContext?.skipped ?? []), message];

    if (this.skipBotAuthor(agentId, config, message.author)) {
      await this.platformEventIngress.forwardMessages(config, burst);

      return;
    }

    // Fold before mention detection so a mention that arrived in an earlier
    // message of the same burst still gates this turn.
    foldInboundBurst(message, messageContext);
    const mentionBotUserId = await this.restoreMissingMentionFlag(config, thread, message);

    const platformThreadId = getInboundPlatformThreadId(config.platform, thread, message);

    // Resolve whether this thread already has a conversation *before* creating
    // one. The mention gate and the free-tier active-conversations gate both run
    // before persistence, so a gated brand-new thread never leaves an orphaned
    // Conversation and participants.
    const existingConversation = await this.conversationService.findByPlatformThread(
      config.environmentId,
      config.organizationId,
      agentId,
      config.integrationId,
      platformThreadId
    );
    const participantsSnapshot = existingConversation ? [...existingConversation.participants] : [];
    const mentionContext = await this.buildMentionContext(
      agentId,
      config,
      thread,
      platformThreadId,
      existingConversation,
      joinThread
    );
    if (
      await this.applyPrePersistenceMentionGate({
        agentId,
        config,
        thread,
        message,
        platformThreadId,
        existingConversation,
        mentionContext,
      })
    ) {
      await this.platformEventIngress.forwardMessages(config, burst);

      return;
    }

    if (await this.planLimitGate.maybeBlock(agentId, config, thread)) {
      return;
    }

    const inboundSubscriber = await this.resolveInboundSubscriber(agentId, config, thread, message);
    if (!inboundSubscriber) {
      return;
    }

    const { resolution, isVerifiedEmailSender } = inboundSubscriber;
    const subscriberId = getResolvedSubscriberId(resolution);

    if (await this.isKeptOutOfAgentInbox(agentId, config, subscriberId)) {
      return;
    }

    const isDashboardTester = isDashboardWebChatSubscriberId(subscriberId);

    // A genuine, non-bot user has messaged the agent (bot-authored echoes were
    // dropped by `skipBotAuthor` above). This — not the raw webhook POST — is what
    // marks the agent–integration link connected and completes onboarding.
    // The dashboard Web Chat tester uses a reserved subscriber the install
    // prompt never copies, so those turns must not stamp Connected.
    if (!isDashboardTester) {
      await this.markIntegrationConnectedOnFirstMessage(agentId, config);
    }

    // Free-tier active-conversations short-circuit: block engagements that would
    // start a *new* active conversation once the included limit is reached.
    // Existing (already-counted) conversations keep working.
    if (await this.planLimitGate.maybeBlockConversation(agentId, config, thread, existingConversation ?? undefined)) {
      return;
    }

    const workflowOriginResolution = await this.workflowOriginService.resolve({
      agentId,
      config,
      platformThreadId,
      subscriberId,
      message,
      existingConversation,
      isDirectMessage: thread.isDM,
    });

    const conversation = await this.conversationService.createOrGetConversation({
      environmentId: config.environmentId,
      organizationId: config.organizationId,
      agentId,
      platform: config.platform,
      integrationId: config.integrationId,
      platformThreadId,
      participantId: subscriberId ?? `${config.platform}:${message.author.userId}`,
      participantType: subscriberId
        ? ConversationParticipantTypeEnum.SUBSCRIBER
        : ConversationParticipantTypeEnum.PLATFORM_USER,
      platformUserId: message.author.userId,
      firstMessageText: resolveInboundFirstMessageText(config.platform, message),
      isDirectMessage: thread.isDM,
      workspaceId: inboundWorkspaceIdOf(config.platform, message.raw),
      identifier: this.webChatConversationIdentifier(config.platform, platformThreadId),
      notificationId: workflowOriginResolution?.notificationId,
      contextKeys:
        config.platform === AgentPlatformEnum.WEB_CHAT
          ? ((message.raw as WebChatRawMessage | undefined)?.contextKeys ?? [])
          : undefined,
    });

    const workflowOrigin = await this.workflowOriginService.resolveForTurn({
      agentId,
      config,
      conversation,
      platformThreadId,
      subscriberId,
      resolution: workflowOriginResolution,
    });

    if (await this.maybeStopKeylessInbound(agentId, config, thread, conversation)) {
      // Email has no other copy of the message. Save it, and skip the agent.
      if (config.platform === AgentPlatformEnum.EMAIL) {
        await this.recordKeylessInboundEmail(agentId, config, conversation, message, {
          subscriberId,
          platformThreadId,
          event,
        });
      }

      return;
    }

    await this.persistThreadSubscription(config, conversation, mentionContext);

    await this.dispatchThenReleaseHeld({
      agentId,
      config,
      thread,
      message,
      burst,
      joinThread,
      event,
      conversation,
      platformThreadId,
      subscriberId,
      resolution,
      isVerifiedEmailSender,
      workflowOrigin,
      mentionContext,
      mentionBotUserId,
      participantsSnapshot,
    });
  }

  /** Saves a subscription this turn made, so the thread's next messages are followed too. */
  private async persistThreadSubscription(
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    mentionContext: ExplicitMentionContext
  ): Promise<void> {
    if (mentionContext.threadSubscribed !== true || conversationThreadSubscribed(conversation) === true) {
      return;
    }

    await this.conversationService.updateMetadata({
      conversationId: conversation._id,
      channel: this.conversationService.getPrimaryChannel(conversation),
      agentIdentifier: config.agentIdentifier,
      environmentId: config.environmentId,
      organizationId: config.organizationId,
      currentMetadata: conversation.metadata ?? {},
      ops: [{ action: 'set', key: AGENT_REPLY_METADATA_KEYS.threadSubscribed, value: true }],
    });
    conversation.metadata = { ...conversation.metadata, [AGENT_REPLY_METADATA_KEYS.threadSubscribed]: true };
  }

  private async buildMentionContext(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    platformThreadId: string,
    conversation: ConversationEntity | null,
    joinThread = false
  ): Promise<ExplicitMentionContext> {
    const replyPolicy = config.replyPolicy ?? AgentReplyPolicyEnum.AUTO_REPLY;
    const otherAgentsOnThread =
      replyPolicy === AgentReplyPolicyEnum.SMART && isNestedSharedThread(config.platform, thread, platformThreadId)
        ? await this.conversationService.countOtherAgentsOnPlatformThread(
            config.environmentId,
            config.organizationId,
            platformThreadId,
            agentId
          )
        : 0;

    return {
      replyPolicy,
      platform: config.platform,
      conversationExists: conversation != null,
      platformThreadId,
      humanParticipantCount: countHumanParticipants(conversation),
      otherAgentCount: countOtherAgentParticipants(conversation, agentId) + otherAgentsOnThread,
      smartMentionRequired: conversationHasSmartMentionRequired(conversation),
      threadSubscribed: joinThread || conversationThreadSubscribed(conversation),
    };
  }

  /**
   * Mention gating that runs before any conversation is persisted, so an
   * unmentioned message in a shared room never creates a conversation. A thread
   * with a pending ask is exempt — that reply is the answer we are waiting for.
   * Also subscribes to threads this agent is allowed to follow unmentioned.
   * Returns true when the message must be dropped.
   */
  private async applyPrePersistenceMentionGate(args: {
    agentId: string;
    config: ResolvedAgentConfig;
    thread: Thread;
    message: Message;
    platformThreadId: string;
    existingConversation: ConversationEntity | null;
    mentionContext: ExplicitMentionContext;
  }): Promise<boolean> {
    const { agentId, config, thread, message, platformThreadId, existingConversation, mentionContext } = args;

    const requiresMention = requiresExplicitMention(thread, message, mentionContext);
    const pendingAsk =
      requiresMention &&
      existingConversation != null &&
      (await this.humanConversationInbound.hasPendingAsk(config.environmentId, existingConversation._id));

    if (requiresMention && !pendingAsk) {
      if (
        mentionContext.threadSubscribed === undefined &&
        mentionContext.replyPolicy === AgentReplyPolicyEnum.SMART &&
        (mentionContext.humanParticipantCount >= 2 || (mentionContext.otherAgentCount ?? 0) > 0) &&
        isNestedSharedThread(config.platform, thread, platformThreadId)
      ) {
        await this.announceMentionRequired({
          agentId,
          config,
          thread,
          platformThreadId,
          conversation: existingConversation,
          triggeringUserId: message.author.userId,
        });
      }

      await thread.unsubscribe();

      return true;
    }

    if (
      followsNestedThreadWithoutMention(mentionContext) &&
      isNestedSharedThread(config.platform, thread, platformThreadId)
    ) {
      await thread.subscribe();
    }

    return false;
  }

  /**
   * Record `connectedAt` the first time a real user messages the agent on this
   * integration. Gated on a genuine inbound message (the caller has already
   * filtered bot-authored events via `skipBotAuthor`) so the agent's own
   * proactive messages — e.g. the post-install welcome DM, which Slack echoes
   * back to our webhook — never mark the integration connected. The conditional
   * `connectedAt: null` filter makes the write idempotent and fires the
   * analytics event exactly once. Placeholder epoch timestamps are treated as
   * unconnected so they can be self-healed on the next genuine inbound message.
   * Fail-soft: connection bookkeeping must never crash the inbound webhook.
   */
  private async markIntegrationConnectedOnFirstMessage(agentId: string, config: ResolvedAgentConfig): Promise<void> {
    try {
      const connectedAt = new Date();
      const { modified } = await this.agentIntegrationRepository.updateOne(
        {
          _environmentId: config.environmentId,
          _organizationId: config.organizationId,
          _agentId: agentId,
          _integrationId: config.integrationId,
          ...agentLinkAwaitingInboundConnectionFilter(),
        },
        { $set: { connectedAt } }
      );

      if (modified === 0) {
        return;
      }

      trackAgentIntegrationFirstWebhook(this.analyticsService, {
        organizationId: config.organizationId,
        environmentId: config.environmentId,
        agentId,
        agentIdentifier: config.agentIdentifier,
        integrationIdentifier: config.integrationIdentifier,
        platform: config.platform,
      });
    } catch (err) {
      this.logger.warn(err, `[agent:${agentId}] Failed to mark integration connected on first user message`);
      captureAgentWarning(err, {
        component: 'agent-inbound-handler',
        operation: 'mark-integration-connected',
        agentId,
      });
    }
  }

  /**
   * An Agent Inbox agent its operator opened to contacts only takes nothing from anyone else: no
   * conversation, no message, no answer to a question, and no reply to the sender. A contact is a
   * subscriber the operator added; one an agent made up for an unknown sender is a stranger, as the inbox
   * labels it. Runs before anything about the message is saved.
   */
  private async isKeptOutOfAgentInbox(
    agentId: string,
    config: ResolvedAgentConfig,
    subscriberId: string | null
  ): Promise<boolean> {
    if (!config.isHumanRelay || config.inboxReach !== 'contacts') {
      return false;
    }

    const subscriber = subscriberId
      ? await this.subscriberRepository.findBySubscriberId(config.environmentId, subscriberId)
      : null;

    if (subscriber && !isAgentProvisionedSubscriber(subscriber)) {
      return false;
    }

    this.logger.info(
      { agentId, environmentId: config.environmentId, platform: config.platform },
      'Agent Inbox agent takes messages from contacts only — dropped one from a stranger'
    );

    return true;
  }

  private async resolveInboundSubscriber(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    message: Message
  ): Promise<{ resolution: SubscriberResolution; isVerifiedEmailSender: boolean } | null> {
    const emailAuthRaw = config.platform === AgentPlatformEnum.EMAIL ? asRecord(message.raw) : undefined;
    const emailSenderCheck: InboundEmailSenderCheck =
      config.platform === AgentPlatformEnum.EMAIL
        ? checkInboundEmailSender(emailAuthRaw, message.author.userId)
        : 'verified';
    const isVerifiedEmailSender = emailSenderCheck === 'verified' || emailSenderCheck === 'verified-without-domains';

    if (emailSenderCheck === 'verified-without-domains') {
      this.logger.warn(
        { agentId, organizationId: config.organizationId, messageId: message.id },
        'Inbound email payload has no DKIM/SPF domains — trusted on its verdicts alone, without checking them against From. Expected only for emails queued before inbound-mail sent the domains.'
      );
    }

    // Open-access agents may lookup-or-provision; restricted stay lookup-only.
    // Keyless email demos stay lookup-only until tool approval.
    const telegramChatId = config.platform === AgentPlatformEnum.TELEGRAM ? extractTelegramChatId(thread) : undefined;
    const canAutoProvision = shouldAutoProvisionInbound({
      platform: config.platform,
      subscriberAccess: config.subscriberAccess,
      isManaged: config.isManaged,
      isKeyless: config.isKeyless,
      isTelegramDm: telegramChatId != null && telegramChatId === message.author.userId,
    });

    try {
      if (!isVerifiedEmailSender) {
        this.logger.warn(
          {
            agentId,
            organizationId: config.organizationId,
            environmentId: config.environmentId,
            fromAddress: message.author.userId,
            dkim: emailAuthRaw?.dkim,
            spf: emailAuthRaw?.spf,
            dkimDomains: emailAuthRaw?.dkimDomains,
            spfDomain: emailAuthRaw?.spfDomain,
            messageId: message.id,
            subscriberAccess: config.subscriberAccess,
            isKeyless: config.isKeyless,
            canAutoProvision,
          },
          emailSenderCheck === 'unaligned'
            ? "Inbound email passed DKIM/SPF only for domains that aren't its From domain — skipping subscriber resolution so a spoofed From cannot assume an existing identity."
            : 'Inbound email sender failed DKIM/SPF verification — skipping subscriber resolution so a spoofed From cannot assume an existing identity.'
        );

        return { resolution: { outcome: 'not_found' }, isVerifiedEmailSender };
      }

      if (canAutoProvision) {
        return {
          resolution: await this.subscriberResolver.resolveOrProvision({
            environmentId: config.environmentId,
            organizationId: config.organizationId,
            platform: config.platform,
            platformUserId: message.author.userId,
            integrationIdentifier: config.integrationIdentifier,
            agentIdentifier: config.agentIdentifier,
            authorFullName: message.author.fullName,
            authorUserName: message.author.userName,
            // Teams multi-tenant: capture the user's tenant from the inbound activity so the endpoint
            // records which (possibly external customer) tenant the user belongs to.
            platformTenantId:
              config.platform === AgentPlatformEnum.TEAMS ? extractMsTeamsTenantId(message.raw) : undefined,
            inboundWorkspaceId: inboundWorkspaceIdOf(config.platform, message.raw),
          }),
          isVerifiedEmailSender,
        };
      }

      return {
        resolution: await this.resolveSubscriber({
          agentId,
          config,
          platformUserId: message.author.userId,
          raw: message.raw,
          operation: 'resolve-subscriber',
        }),
        isVerifiedEmailSender,
      };
    } catch (err) {
      if (err instanceof ConnectOrgSubscriberCapExceededError) {
        this.logger.warn(
          { agentId, organizationId: config.organizationId, count: err.count, limit: err.limit },
          'Connect org at auto-provisioned subscriber cap — posting tier-upgrade card and skipping dispatch.'
        );
        await this.postCapacityReachedReply(agentId, config, thread, message);

        return null;
      }

      /**
       * Only `resolveOrProvision` on open-access Slack / Teams / Telegram /
       * email / WhatsApp / Sendblue can reach here - the `resolveSubscriber` read path
       * maps its own failures to an `error` outcome internally and never throws.
       * For auto-provision platforms an unknown error means we don't know the
       * subscriber state, so we keep dispatch off and surface the failure rather
       * than silently degrading to a PLATFORM_USER participant the
       * removed-anonymous-state contract was meant to eliminate.
       */
      captureAgentWarning(err, { component: 'agent-inbound-handler', operation: 'resolve-subscriber', agentId });

      throw err;
    }
  }

  /**
   * Their message opened the WhatsApp window, so what waited for it goes out after it is handled. Only after their
   * words were read: they wrote them before they saw it, so they never answer it.
   */
  private async dispatchThenReleaseHeld(
    args: Parameters<AgentInboundHandler['dispatchInboundTurn']>[0]
  ): Promise<void> {
    try {
      await this.dispatchInboundTurn(args);
    } finally {
      await this.whatsAppHeldRelease
        .release({
          agentId: args.agentId,
          config: args.config,
          subscriberId: args.subscriberId,
          platformUserId: args.platformThreadId.split(':').pop() ?? '',
        })
        .catch((err) => this.logger.warn({ err, agentId: args.agentId }, 'Could not send what was held on WhatsApp'));
    }
  }

  private async dispatchInboundTurn(args: {
    agentId: string;
    config: ResolvedAgentConfig;
    thread: Thread;
    message: Message;
    /** The messages folded into this turn, oldest first, as they arrived. */
    burst: Message[];
    joinThread: boolean;
    event: AgentEventEnum;
    conversation: ConversationEntity;
    platformThreadId: string;
    subscriberId: string | null;
    resolution: SubscriberResolution;
    isVerifiedEmailSender: boolean;
    workflowOrigin: Awaited<ReturnType<WorkflowOriginService['resolveForTurn']>>;
    mentionContext: ExplicitMentionContext;
    /** This agent's bot user id, when the mention-flag repair already resolved it. */
    mentionBotUserId?: string;
    /**
     * Participants as they were *before* `createOrGetConversation` added this
     * sender, so smart-policy join detection can still tell a newcomer from the
     * thread's incumbent human.
     */
    participantsSnapshot: ConversationParticipant[];
  }): Promise<void> {
    const {
      agentId,
      config,
      thread,
      message,
      burst,
      joinThread,
      event,
      conversation,
      platformThreadId,
      subscriberId,
      isVerifiedEmailSender,
      workflowOrigin,
      mentionContext,
      mentionBotUserId,
      participantsSnapshot,
    } = args;
    let { resolution } = args;
    const storedAttachments = await this.storeInboundAttachments(config, conversation, message);
    const isFirstMessage = !this.conversationService.getPrimaryChannel(conversation).firstPlatformMessageId;

    const unseenThreadMessages = await seedSlackThreadHistory({
      agentId,
      config,
      conversation,
      thread,
      message,
      platformThreadId,
      workflowOrigin,
      isJoining: joinThread,
      conversationService: this.conversationService,
      logger: this.logger,
      isRefused: async (platformUserId) => {
        const authorResolution = await this.resolveSubscriber({
          agentId,
          config,
          platformUserId,
          // Read in the thread of this message, so in its workspace.
          raw: message.raw,
          operation: 'resolve-subscriber-thread-history',
        });
        const access = await this.decideInboundAccess({
          event: AgentEventEnum.ON_MESSAGE,
          config,
          resolution: authorResolution,
          sender: await this.loadTurnSender({ config, conversation, resolution: authorResolution, platformUserId }),
          emailSenderUnverified: false,
        });

        return access.verdict === 'refuse';
      },
    });

    const [subscriber, agent] = await Promise.all([
      subscriberId
        ? this.subscriberRepository.findBySubscriberId(config.environmentId, subscriberId)
        : Promise.resolve(null),
      this.agentRepository.findOne({ _id: agentId, _environmentId: config.environmentId }, [
        '_id',
        'runtime',
        'managedRuntime',
      ]),
    ]);

    // An id that resolved but whose Subscriber record cannot be loaded is an
    // internal inconsistency, not a sender problem — reclassify so downstream
    // gates reply with the transient copy instead of rejecting the sender.
    if (resolution.outcome === 'resolved' && !subscriber) {
      resolution = {
        outcome: 'error',
        err: new Error(`Subscriber record ${resolution.subscriberId} not found after resolution`),
      };
    }

    const {
      context,
      bridgeUrl: bridgeUrlOverride,
      lookupFailed: contextLookupFailed,
    } = await this.connectionContextResolver.resolve(config, message.raw, message.author?.userId);
    const sender: InboundSender = { subscriber, context, bridgeUrlOverride, contextLookupFailed };

    const runtime = this.runtimeResolver.resolve(agent);
    const turn: ConversationTurn = {
      agentId,
      agent: agent ?? { _id: agentId },
      config,
      conversation,
      ...sender,
      subscriberResolution: resolution,
      message,
      event,
      thread,
      platformThreadId,
      platformUserId: message.author.userId,
      storedAttachments: message.attachments?.length ? storedAttachments : undefined,
      workflowOrigin: workflowOrigin ?? undefined,
      unseenThreadMessages,
    };

    const access = await this.decideInboundAccess({
      event,
      config,
      resolution,
      sender,
      emailSenderUnverified: !isVerifiedEmailSender,
    });
    // The agent can join on a message this thread already recorded, e.g. one the mention gate stopped below.
    const alreadyRecorded =
      joinThread &&
      (await this.conversationService.resolveCurrentMessage(config.environmentId, conversation._id, message.id)) !==
        null;
    if (!alreadyRecorded) {
      await this.recordInboundMessage(agentId, config, conversation, message, {
        subscriberId,
        platformThreadId,
        storedAttachments,
        event,
        isFirstMessage,
        accessRefused: access.verdict === 'refuse',
      });
    }

    // An unmentioned message in a shared thread stays silent, so a refused sender learns nothing there.
    if (
      await this.stopUnlessAdmitted(turn, access, {
        emailSenderUnverified: !isVerifiedEmailSender,
        silent:
          requiresExplicitMention(thread, message, mentionContext) ||
          (mentionContext.threadSubscribed === true && message.isMention !== true),
      })
    ) {
      return;
    }

    // On buttonless platforms (iMessage/SMS) a pending tool approval is answered by texting back YES / NO.
    if (
      event === AgentEventEnum.ON_MESSAGE &&
      (await this.replyApprovalInterceptor.tryHandleAsApprovalReply(turn, runtime))
    ) {
      return;
    }

    if (event === AgentEventEnum.ON_MESSAGE && (await this.humanConversationInbound.tryHandleMessage(turn))) {
      return;
    }

    if (
      await this.maybeStopOnMentionGate({
        agentId,
        config,
        thread,
        message,
        event,
        conversation,
        platformThreadId,
        subscriberId,
        mentionContext,
        mentionBotUserId,
        participantsSnapshot,
      })
    ) {
      await this.platformEventIngress.forwardMessages(config, burst);

      return;
    }

    if (!config.isManaged) {
      await this.inboundAck.showWorkingSignal({
        agentId,
        config,
        platformThreadId,
        platformMessageId: message?.id,
        isFirstMessage,
      });
    }

    await runtime.dispatch(turn);
  }

  private decideInboundAccess(input: Parameters<typeof decideInboundAccess>[0]): Promise<InboundAccess> {
    return decideInboundAccess(input, this.featureFlagsService);
  }

  /** Replies to a refusal when the event speaks. Returns true unless the sender was admitted. */
  private async stopUnlessAdmitted(
    turn: ConversationTurn,
    access: InboundAccess,
    opts: { emailSenderUnverified?: boolean; silent?: boolean } = {}
  ): Promise<boolean> {
    const logContext = {
      agentId: turn.agentId,
      environmentId: turn.config.environmentId,
      organizationId: turn.config.organizationId,
      platform: turn.config.platform,
      conversationId: turn.conversation._id,
      event: turn.event,
    };

    if (access.verdict === 'drop') {
      this.logger.warn(
        { ...logContext, senderPlatformUserId: turn.platformUserId },
        'Managed open-access leftover without subscriber — skipping dispatch without denial reply'
      );
    }

    if (access.verdict === 'refuse' && turn.config.subscriberAccess === AgentSubscriberAccessEnum.RULE) {
      const { refusal } = access;
      this.logger.warn(
        {
          ...logContext,
          subscriberId: turn.subscriber?.subscriberId,
          refusal: refusal.kind,
          ...(refusal.kind === 'error' ? { reason: refusal.reason } : {}),
        },
        'Agent access rule refused inbound event'
      );
    }

    if (access.verdict === 'refuse') {
      await replyToRefusal(turn, access.refusal, {
        logger: this.logger,
        outboundGateway: this.outboundGateway,
        conversationService: this.conversationService,
        emailSenderUnverified: opts.emailSenderUnverified ?? false,
        silent: opts.silent,
      });
    }

    return access.verdict !== 'admit';
  }

  /**
   * Mention gating that has to run *after* the HITL interceptor, so an
   * unmentioned reply can still settle a pending ask. Under the SMART policy it
   * also detects the moment an agent's exclusive thread stops being exclusive —
   * a teammate joins, another agent is already in the thread, or the incumbent
   * mentions someone else — and steps back out of the thread. Returns true when
   * the turn must stop here.
   */
  private async maybeStopOnMentionGate(args: {
    agentId: string;
    config: ResolvedAgentConfig;
    thread: Thread;
    message: Message;
    event: AgentEventEnum;
    conversation: ConversationEntity;
    platformThreadId: string;
    subscriberId: string | null;
    mentionContext: ExplicitMentionContext;
    mentionBotUserId?: string;
    participantsSnapshot: ConversationParticipant[];
  }): Promise<boolean> {
    const {
      agentId,
      config,
      thread,
      message,
      event,
      conversation,
      platformThreadId,
      subscriberId,
      mentionContext,
      participantsSnapshot,
    } = args;

    if (event !== AgentEventEnum.ON_MESSAGE) {
      return false;
    }

    if (requiresExplicitMention(thread, message, mentionContext)) {
      return true;
    }

    // The agent's code chose for this thread, so Smart does not step in or out of it.
    if (mentionContext.threadSubscribed !== undefined) {
      return false;
    }

    const botUserId =
      args.mentionBotUserId ??
      (mentionContext.replyPolicy === AgentReplyPolicyEnum.SMART &&
      mentionContext.humanParticipantCount === 1 &&
      (mentionContext.otherAgentCount ?? 0) === 0 &&
      messageContainsUserMention(message, config.platform)
        ? await this.resolveMentionBotUserId(config, message)
        : undefined);

    const exclusiveThreadEnd = detectSmartExclusiveThreadEnded({
      replyPolicy: mentionContext.replyPolicy,
      participantsSnapshot,
      subscriberId,
      platform: config.platform,
      platformUserId: message.author?.userId,
      botUserId,
      message,
      otherAgentCount: mentionContext.otherAgentCount,
    });

    if (exclusiveThreadEnd == null || !isNestedSharedThread(config.platform, thread, platformThreadId)) {
      return false;
    }

    const announced = await this.announceMentionRequired({
      agentId,
      config,
      thread,
      platformThreadId,
      conversation,
      triggeringUserId: message.author.userId,
      joinerName: exclusiveThreadEnd === 'join' ? message.author?.fullName : undefined,
    });

    if (!announced) {
      // The transition was not recorded, so a later mention would resubscribe
      // and auto-follow again. Keep following until it can be saved.
      return false;
    }

    await thread.unsubscribe();

    // A message that did mention the agent still gets answered — the notice
    // above just tells the room the agent now needs mentioning.
    return message.isMention !== true;
  }

  private async maybeStopKeylessInbound(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    conversation: ConversationEntity,
    { postCard = true }: { postCard?: boolean } = {}
  ): Promise<boolean> {
    if (!config.isKeyless) {
      return false;
    }

    if (config.platform === AgentPlatformEnum.EMAIL) {
      if (postCard) {
        await this.postKeylessEmailClaim(agentId, config, thread);
      }

      return true;
    }

    const aiEnabled = await this.keylessAbuseGuard.isKeylessAgentAiEnabled(config.organizationId);

    if (!aiEnabled) {
      if (postCard) {
        await this.postKeylessSignupCta(agentId, config, thread, conversation);
      }

      return true;
    }

    if (await this.connectClaimTokenService.isSignupCtaPosted(conversation._id)) {
      return true;
    }

    if (await this.isKeylessDemoCapReached(config, conversation._id)) {
      if (postCard) {
        await this.postKeylessSignupCta(agentId, config, thread, conversation);
      }

      return true;
    }

    return false;
  }

  /** Persist a keyless inbound email without dispatching a turn. */
  private async recordKeylessInboundEmail(
    agentId: string,
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    message: Message,
    context: { subscriberId: string | null; platformThreadId: string; event: AgentEventEnum }
  ): Promise<void> {
    const storedAttachments = await this.storeInboundAttachments(config, conversation, message);
    const isFirstMessage = !this.conversationService.getPrimaryChannel(conversation).firstPlatformMessageId;

    await this.recordInboundMessage(agentId, config, conversation, message, {
      ...context,
      storedAttachments,
      isFirstMessage,
    });
  }

  /** Telegram `/start <code>` is control input; when present it is always consumed here. */
  private async consumeTelegramStartLink(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    message: Message,
    messageContext?: MessageContext
  ): Promise<boolean> {
    if (config.platform !== AgentPlatformEnum.TELEGRAM) {
      return false;
    }

    for (const inbound of [...(messageContext?.skipped ?? []), message]) {
      const startToken = extractTelegramStartToken(inbound.text);
      if (startToken) {
        return this.handleTelegramSubscriberLink(agentId, config, thread, inbound, startToken);
      }
    }

    return false;
  }

  /**
   * Public conversation identifier is bare `conv_*`; chat-sdk thread ids are
   * `web_chat:conv_*` so the registry can resolve the adapter by prefix.
   */
  private webChatConversationIdentifier(platform: AgentPlatformEnum, platformThreadId: string): string | undefined {
    if (platform !== AgentPlatformEnum.WEB_CHAT) {
      return undefined;
    }

    return platformThreadId.startsWith('web_chat:') ? platformThreadId.slice('web_chat:'.length) : platformThreadId;
  }

  private async storeInboundAttachments(
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    message: Message
  ): Promise<StoredAttachment[] | undefined> {
    if (!message.attachments?.length) {
      return undefined;
    }

    const stored = await this.attachmentStorage.storeInbound(message.attachments, {
      organizationId: config.organizationId,
      environmentId: config.environmentId,
      conversationId: String(conversation._id),
      platformMessageId: message.id ?? `unknown-${Date.now()}`,
      platform: config.platform,
    });

    if (!stored.length) {
      this.logger.warn(
        { platform: config.platform, messageId: message.id, inboundCount: message.attachments.length },
        'Inbound attachments were present but none could be stored'
      );
    }

    return stored;
  }

  /** Persist the inbound activity, emit analytics, and capture the first platform message id. */
  private async recordInboundMessage(
    agentId: string,
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    message: Message,
    context: {
      subscriberId: string | null;
      platformThreadId: string;
      storedAttachments?: StoredAttachment[];
      event: AgentEventEnum;
      isFirstMessage: boolean;
      accessRefused?: boolean;
    }
  ): Promise<void> {
    const { subscriberId, platformThreadId, storedAttachments, event, isFirstMessage, accessRefused } = context;
    const senderType = subscriberId
      ? ConversationActivitySenderTypeEnum.SUBSCRIBER
      : ConversationActivitySenderTypeEnum.PLATFORM_USER;
    const richContent = storedAttachments?.length
      ? {
          attachments: storedAttachments.map(({ type, name, mimeType, size, storageKey }) => ({
            type,
            name,
            mimeType,
            size,
            storageKey,
          })),
        }
      : undefined;

    await this.conversationService.persistInboundMessage({
      conversationId: conversation._id,
      platform: config.platform,
      integrationId: config.integrationId,
      platformThreadId,
      senderType,
      senderId: subscriberId ?? `${config.platform}:${message.author.userId}`,
      senderName: message.author.fullName,
      content: message.text,
      richContent,
      hasPlatformAttachments: Boolean(message.attachments?.length),
      platformMessageId: message.id,
      identifier: config.platform === AgentPlatformEnum.WEB_CHAT ? message.id : undefined,
      accessRefused,
      environmentId: config.environmentId,
      organizationId: config.organizationId,
    });

    trackAgentInboundMessage(this.analyticsService, {
      organizationId: config.organizationId,
      environmentId: config.environmentId,
      agentId,
      agentIdentifier: config.agentIdentifier,
      integrationIdentifier: config.integrationIdentifier,
      platform: config.platform,
      conversationId: conversation._id,
      agentEvent: event,
      isFirstMessageInThread: isFirstMessage,
    });

    if (isFirstMessage && message.id) {
      /*
       * Reflect the first message id on the in-memory conversation immediately so
       * downstream context builders (e.g. platformContext.email.rootMessageId) read
       * a consistent value within this turn, even though the DB write below is
       * fire-and-forget.
       */
      this.conversationService.getPrimaryChannel(conversation).firstPlatformMessageId = message.id;

      this.conversationService
        .setFirstPlatformMessageId(
          config.environmentId,
          config.organizationId,
          conversation._id,
          platformThreadId,
          message.id
        )
        .catch((err) => {
          this.logger.warn(err, `[agent:${agentId}] Failed to store firstPlatformMessageId`);
          captureAgentWarning(err, {
            component: 'agent-inbound-handler',
            operation: 'store-first-platform-message-id',
            agentId,
          });
        });
    }
  }

  /**
   * Read-path resolution that never throws: lookup failures are mapped to an
   * `error` outcome instead of being flattened to `null`, so downstream gates
   * (and their logs) can tell "no such subscriber" apart from "resolution broke".
   */
  private async resolveSubscriber({
    agentId,
    config,
    platformUserId,
    raw,
    operation,
  }: {
    agentId: string;
    config: ResolvedAgentConfig;
    platformUserId: string;
    /** The platform payload, which says the workspace the turn happened in. */
    raw: unknown;
    operation: string;
  }): Promise<SubscriberResolution> {
    try {
      return await this.subscriberResolver.resolveSubscriber({
        environmentId: config.environmentId,
        organizationId: config.organizationId,
        platform: config.platform,
        platformUserId,
        integrationIdentifier: config.integrationIdentifier,
        agentIdentifier: config.agentIdentifier,
        // A relay's WhatsApp senders are its contacts only by a number they proved, never by a profile phone.
        isHumanRelay: config.isHumanRelay,
        inboundWorkspaceId: inboundWorkspaceIdOf(config.platform, raw),
        isOpenAccess: config.subscriberAccess === AgentSubscriberAccessEnum.OPEN,
      });
    } catch (err) {
      this.logger.warn(err, `[agent:${agentId}] Subscriber resolution failed (${operation}), continuing without it`);
      captureAgentWarning(err, { component: 'agent-inbound-handler', operation, agentId });

      return { outcome: 'error', err };
    }
  }

  /** chat-sdk types `isBot` as `boolean | 'unknown'`; anything except `true` is treated as a non-bot author. */
  private skipBotAuthor(
    agentId: string,
    config: ResolvedAgentConfig,
    author: { userId?: string; isBot?: boolean | 'unknown' } | undefined
  ): boolean {
    if (author?.isBot !== true) {
      return false;
    }

    this.analyticsService.track('[Agent Platform] - Bot author inbound skipped', config.organizationId, {
      _organization: config.organizationId,
      environmentId: config.environmentId,
      platform: config.platform,
      agentIdentifier: config.agentIdentifier,
    });
    this.logger.debug(
      `[agent:${agentId}] Inbound from bot author ${config.platform}:${author.userId ?? '<unknown>'} skipped without dispatch`
    );

    return true;
  }

  /**
   * Process a Telegram `/start <code>` deep-link payload as a subscriber-link
   * request. `/start <code>` is control input and is always consumed here —
   * the handler never falls through to normal bridge processing so the code
   * cannot be persisted or forwarded as regular content.
   */
  private async handleTelegramSubscriberLink(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    message: Message,
    code: string
  ): Promise<boolean> {
    const chatId = extractTelegramChatId(thread);
    if (!chatId) {
      this.logger.warn(
        `[agent:${agentId}] Telegram /start payload received but channelId is missing — dropping as invalid control input`
      );
      await this.safePostInboundReply(thread, SUBSCRIBER_LINK_INVALID_REPLY, agentId, message);

      return true;
    }

    const result = await this.startCodeService.consumeIfMatches(code, {
      environmentId: config.environmentId,
      organizationId: config.organizationId,
      integrationId: config.integrationId,
      linkScope: agentTelegramLinkScope(config.agentIdentifier),
    });

    if (result.status === 'mismatch') {
      await this.safePostInboundReply(thread, SUBSCRIBER_LINK_WRONG_BOT_REPLY, agentId, message);

      return true;
    }

    if (result.status === 'consumed') {
      const { payload } = result;
      try {
        const linkResult = await this.linkTelegramChatToSubscriber.execute(
          LinkTelegramChatToSubscriberCommand.create({
            environmentId: payload._environmentId,
            organizationId: payload._organizationId,
            linkScope: payload.linkScope,
            integrationId: payload._integrationId,
            subscriberId: payload.subscriberId,
            chatId,
            context: payload.context,
            contextKeys: payload.contextKeys,
          })
        );

        // `/start` only links the chat to the subscriber; Layer-1 onboarding completes on
        // the next genuine inbound message (handled in `handle()`), matching Slack's
        // "install ≠ connected" split and the dashboard "Send a test message" step.

        // An Agent Inbox contact's card shows their Telegram handle from the moment they connect.
        await this.contactHandles.refresh({
          config,
          subscriberId: linkResult.subscriberId,
          platformUserId: chatId,
          message,
        });

        const reply = linkResult.created ? SUBSCRIBER_LINK_SUCCESS_REPLY : SUBSCRIBER_LINK_DUPLICATE_REPLY;
        await this.safePostInboundReply(thread, reply, agentId, message);
      } catch (err) {
        if (err instanceof NotFoundException) {
          await this.safePostInboundReply(thread, SUBSCRIBER_LINK_INVALID_REPLY, agentId, message);
        } else {
          this.logger.error(err, `[agent:${agentId}] Unexpected failure linking Telegram chat to subscriber`);
          captureAgentException(err, {
            component: 'agent-inbound-handler',
            operation: 'link-telegram-subscriber',
            agentId,
          });
          await this.safePostInboundReply(thread, SUBSCRIBER_LINK_INVALID_REPLY, agentId, message);
        }
      }

      return true;
    }

    const existing = await this.channelEndpointRepository.findByPlatformIdentity({
      _environmentId: config.environmentId,
      _organizationId: config.organizationId,
      integrationIdentifier: config.integrationIdentifier,
      type: ENDPOINT_TYPES.TELEGRAM_CHAT,
      endpointField: 'chatId',
      endpointValue: chatId,
    });

    const reply = existing ? SUBSCRIBER_LINK_DUPLICATE_REPLY : SUBSCRIBER_LINK_EXPIRED_REPLY;
    await this.safePostInboundReply(thread, reply, agentId, message);

    return true;
  }

  private async safePostInboundReply(thread: Thread, text: string, agentId: string, message: Message): Promise<void> {
    try {
      await this.outboundGateway.replyOnThread(thread, { markdown: text });
    } catch (err) {
      this.logger.warn(
        err,
        `[agent:${agentId}] Failed to post Telegram subscriber-link reply for inbound message ${message.id ?? '<unknown>'}`
      );
      captureAgentWarning(err, {
        component: 'agent-inbound-handler',
        operation: 'post-telegram-subscriber-link-reply',
        agentId,
      });
    }
  }

  /**
   * Privately tells the triggering user the agent now needs @-mentioning.
   * Announced once per
   * conversation — the thread keeps producing the same "no longer exclusive"
   * verdict on every later message, and repeating the notice each time (even
   * on messages that did mention the agent) is noise. The flag is saved only
   * after the ephemeral notice posts, so a Slack/Teams reject stays retryable.
   * Returns false when the notice could not be posted or
   * the transition could not be saved.
   */
  private async announceMentionRequired(args: {
    agentId: string;
    config: ResolvedAgentConfig;
    thread: Thread;
    platformThreadId: string;
    conversation: ConversationEntity | null;
    triggeringUserId: string;
    joinerName?: string;
  }): Promise<boolean> {
    const { agentId, config, thread, platformThreadId, conversation, triggeringUserId, joinerName } = args;

    if (conversationHasSmartMentionRequired(conversation)) {
      return true;
    }

    const posted = await this.postMentionRequiredNotice(
      agentId,
      config,
      thread,
      platformThreadId,
      triggeringUserId,
      joinerName
    );

    if (!posted) {
      return false;
    }

    if (conversation && !(await this.markSmartMentionRequired(config, conversation))) {
      return false;
    }

    return true;
  }

  private async markSmartMentionRequired(
    config: ResolvedAgentConfig,
    conversation: ConversationEntity
  ): Promise<boolean> {
    if (conversationHasSmartMentionRequired(conversation)) {
      return true;
    }

    try {
      await this.conversationService.updateMetadata({
        conversationId: conversation._id,
        channel: this.conversationService.getPrimaryChannel(conversation),
        agentIdentifier: config.agentIdentifier,
        environmentId: config.environmentId,
        organizationId: config.organizationId,
        currentMetadata: conversation.metadata ?? {},
        ops: [{ action: 'set', key: AGENT_REPLY_METADATA_KEYS.smartMentionRequired, value: true }],
      });

      return true;
    } catch (err) {
      this.logger.warn(err, `[agent:${config.agentId}] Failed to persist smart reply-policy mention-required flag`);
      captureAgentWarning(err, {
        component: 'agent-inbound-handler',
        operation: 'mark-smart-mention-required',
        agentId: config.agentId,
        platform: config.platform,
      });

      return false;
    }
  }

  /**
   * The chat SDK only flags a Slack mention when the agent's bot user id is on
   * the adapter's per-event request context. A multi-workspace app resolves that
   * id per event, so a miss makes a message that did @-mention the agent look
   * unmentioned — the reply-policy gate then answers with the "@-mention me"
   * notice and drops the turn instead of replying. Resolve the id directly
   * (outside the adapter's request scope) and re-check the raw payload before
   * any gate reads the flag. Returns the bot user id when it was looked up, so
   * the later teammate-mention check can reuse it.
   */
  private async restoreMissingMentionFlag(
    config: ResolvedAgentConfig,
    thread: Thread,
    message: Message
  ): Promise<string | undefined> {
    const mentionGatedPolicy =
      config.replyPolicy === AgentReplyPolicyEnum.SMART || config.replyPolicy === AgentReplyPolicyEnum.MENTION_ONLY;

    if (
      message.isMention === true ||
      thread.isDM ||
      !mentionGatedPolicy ||
      !messageContainsUserMention(message, config.platform)
    ) {
      return undefined;
    }

    const botUserId = await this.resolveMentionBotUserId(config, message);
    const mention = await checkAgentMention(message, config.platform, botUserId);

    if (mention.mentioned) {
      message.isMention = true;
      this.logger.debug(
        `[agent:${config.agentId}] Inbound message ${message.id ?? '<unknown>'} @-mentions this agent but arrived without the mention flag; treating it as a mention`
      );
    } else if (mention.rejected) {
      this.logger.debug(
        { err: mention.rejected },
        `[agent:${config.agentId}] Inbound message ${message.id ?? '<unknown>'} mention check failed; treating it as unmentioned`
      );
    }

    return botUserId;
  }

  private async resolveMentionBotUserId(config: ResolvedAgentConfig, message: Message): Promise<string | undefined> {
    switch (config.platform) {
      case AgentPlatformEnum.SLACK: {
        try {
          const workspaceId = inboundWorkspaceIdOf(config.platform, message.raw);
          const installation = await this.agentConfigResolver.resolveSlackInstallation(
            config.environmentId,
            config.organizationId,
            config.integrationIdentifier,
            workspaceId
          );

          return installation?.botUserId;
        } catch (err) {
          this.logger.warn(
            { err, agentId: config.agentId },
            'Failed to resolve Slack bot user id for teammate-mention detection'
          );

          return undefined;
        }
      }
      case AgentPlatformEnum.TEAMS:
        return config.credentials.clientId;
      case AgentPlatformEnum.WHATSAPP:
      case AgentPlatformEnum.EMAIL:
      case AgentPlatformEnum.TELEGRAM:
      case AgentPlatformEnum.SENDBLUE:
      case AgentPlatformEnum.PHOTON_IMESSAGE:
      case AgentPlatformEnum.WEB_CHAT:
        return undefined;
      default: {
        const exhaustiveCheck: never = config.platform;

        return exhaustiveCheck;
      }
    }
  }

  private async postMentionRequiredNotice(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    platformThreadId: string,
    triggeringUserId: string,
    joinerName?: string
  ): Promise<boolean> {
    const markdown = buildMentionRequiredNoticeReply({ joinerName, agentName: config.agentName });

    try {
      applyPlatformThreadIdToThread(thread, platformThreadId);
      const sent = await thread.postEphemeral(triggeringUserId, { markdown }, { fallbackToDM: false });

      return sent !== null;
    } catch (err) {
      this.logger.warn(err, `[agent:${agentId}] Failed to post ephemeral smart reply-policy mention notice`);
      captureAgentWarning(err, {
        component: 'agent-inbound-handler',
        operation: 'post-mention-required-notice',
        agentId,
        platform: config.platform,
      });

      return false;
    }
  }

  /**
   * Surface the tier-upgrade prompt when the Connect-org auto-provisioned
   * subscriber cap is hit. Posted on the live inbound thread via the outbound
   * gateway (mirrors `safePostInboundReply`). Errors are logged but swallowed —
   * failing to post the capacity card should not crash the inbound webhook.
   */
  private async postCapacityReachedReply(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    message: Message
  ): Promise<void> {
    /**
     * `ConnectOrgSubscriberCapExceededError` is only thrown by the ChannelEndpoint
     * branch of `resolveOrProvision` (`AUTO_PROVISION_PLATFORMS`). Open-access
     * email/WhatsApp/Sendblue soft-fail instead. The cast narrows `config.platform` to
     * the union the card builder accepts and keeps the exhaustive-record check
     * honest.
     */
    const platform = config.platform as AutoProvisionPlatform;

    try {
      await this.outboundGateway.replyOnThreadWithCard(thread, buildCapacityReachedCard(platform));
    } catch (err) {
      this.logger.warn(
        err,
        `[agent:${agentId}] Failed to post auto-provision capacity-reached card for inbound message ${message.id ?? '<unknown>'}`
      );
      captureAgentWarning(err, {
        component: 'agent-inbound-handler',
        operation: 'post-capacity-reached-card',
        agentId,
        platform: config.platform,
      });
    }
  }

  private async isKeylessDemoCapReached(config: ResolvedAgentConfig, conversationId: string): Promise<boolean> {
    const agentReplies = await this.conversationService.countAgentMessages(config.environmentId, conversationId);

    return agentReplies >= KEYLESS_DEMO_REPLY_CAP;
  }

  /**
   * The only email a keyless inbox sends. Anyone but the declared operator, and
   * every message after the first, gets silence. The turn is not dispatched.
   */
  private async postKeylessEmailClaim(agentId: string, config: ResolvedAgentConfig, thread: Thread): Promise<void> {
    const sender = senderAddressFromEmailThread(thread.id);
    if (!sender) {
      return;
    }

    const ctaKey = keylessEmailClaimCtaKey(config.environmentId);
    let claimed = false;

    try {
      const card = await this.keylessEmailGate.resolveOperatorClaimCard({
        environmentId: config.environmentId,
        organizationId: config.organizationId,
        agentId,
        sender,
      });

      if (!card) {
        return;
      }

      // The gate already holds the once-flag. Give it back if this send does not land.
      claimed = true;
      await this.outboundGateway.replyOnThreadWithCard(thread, card);
    } catch (err) {
      if (claimed) {
        await this.connectClaimTokenService.releaseSignupCtaPosted(ctaKey).catch(() => undefined);
      }

      this.logger.warn(err, `[agent:${agentId}] Failed to send the keyless email claim`);
      captureAgentWarning(err, {
        component: 'agent-inbound-handler',
        operation: 'post-keyless-email-claim',
        agentId,
      });
    }
  }

  private async postKeylessSignupCta(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    conversation: ConversationEntity
  ): Promise<void> {
    try {
      if (await this.connectClaimTokenService.isSignupCtaPosted(conversation._id)) {
        return;
      }

      const { token } = await this.connectClaimTokenService.issueOrGetForEnvironment({
        env: config.environmentId,
        org: config.organizationId,
      });
      const claimUrl = buildConnectClaimUrl(token);
      const channel = this.conversationService.getPrimaryChannel(conversation);
      const card = buildKeylessSignupCard(claimUrl);

      await this.outboundGateway.replyOnThreadWithCard(thread, card, {
        persist: {
          conversationId: conversation._id,
          channel,
          agentIdentifier: config.agentIdentifier,
          content: card.title ?? '[Card]',
          richContent: { card },
          environmentId: config.environmentId,
          organizationId: config.organizationId,
        },
      });

      await this.connectClaimTokenService.tryMarkSignupCtaPosted(conversation._id);
    } catch (err) {
      this.logger.warn(err, `[agent:${agentId}] Failed to post keyless signup CTA`);
      captureAgentWarning(err, {
        component: 'agent-inbound-handler',
        operation: 'post-keyless-signup-cta',
        agentId,
      });
    }
  }

  async handleMessageUpdated(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    message: Message,
    previousMessage?: Message
  ): Promise<void> {
    const platformUserId = message.author?.userId;
    if (this.skipBotAuthor(agentId, config, message.author)) {
      return;
    }

    const conversation = await this.conversationService.findByPlatformThread(
      config.environmentId,
      config.organizationId,
      config.agentId,
      config.integrationId,
      thread.id
    );
    if (!conversation) {
      return;
    }

    const resolution = await this.resolveEventSubscriber(
      agentId,
      config,
      platformUserId,
      message.raw,
      'message-updated'
    );

    // Contacts only: a stranger can't change the inbox by editing a message either.
    if (await this.isKeptOutOfAgentInbox(agentId, config, getResolvedSubscriberId(resolution))) {
      return;
    }

    const storedAttachments = await this.storeInboundAttachments(config, conversation, message);
    const richContent = Array.isArray(message.attachments)
      ? {
          attachments: (storedAttachments ?? []).map(({ type, name, mimeType, size, storageKey }) => ({
            type,
            name,
            mimeType,
            size,
            storageKey,
          })),
        }
      : undefined;
    const editedAt =
      message.metadata?.editedAt instanceof Date && !Number.isNaN(message.metadata.editedAt.getTime())
        ? message.metadata.editedAt.toISOString()
        : new Date().toISOString();

    const event = AgentEventEnum.ON_MESSAGE_UPDATED;
    const sender = await this.loadTurnSender({ config, conversation, resolution, platformUserId, raw: message.raw });
    const access = await this.decideInboundAccess({
      event,
      config,
      resolution,
      sender,
      emailSenderUnverified: false,
    });

    // The agent gets the version it already read, never the platform's copy of a refused one.
    const stored = message.id
      ? await this.conversationService.resolveCurrentMessage(config.environmentId, conversation._id, message.id)
      : null;
    const previousForAgent =
      previousMessage && !stored?.accessRefused
        ? withText(previousMessage, agentVisibleText(stored, previousMessage.text))
        : null;

    if (message.id) {
      await this.conversationService.updateInboundMessage({
        conversationId: conversation._id,
        platformMessageId: message.id,
        content: message.text,
        richContent,
        hasPlatformAttachments: Boolean(message.attachments?.length),
        editedAt,
        accessRefused: access.verdict === 'refuse',
        environmentId: config.environmentId,
        organizationId: config.organizationId,
      });
    }

    if (
      await this.isExistingConversationEventBlocked({
        agentId,
        config,
        conversation,
        thread,
        platformThreadId: thread.id,
        mentionMessage: message,
        postCard: true,
      })
    ) {
      return;
    }

    trackAgentInboundMessage(this.analyticsService, {
      organizationId: config.organizationId,
      environmentId: config.environmentId,
      agentId,
      agentIdentifier: config.agentIdentifier,
      integrationIdentifier: config.integrationIdentifier,
      platform: config.platform,
      conversationId: conversation._id,
      agentEvent: event,
      isFirstMessageInThread: false,
    });

    const { turn, runtime } = await this.buildExistingConversationTurn({
      agentId,
      config,
      conversation,
      thread,
      platformThreadId: thread.id,
      message,
      previousMessage: previousForAgent,
      event,
      resolution,
      platformUserId,
      raw: message.raw,
      storedAttachments,
      deliveryRevision: editedAt,
      sender,
    });
    await this.dispatchExistingConversationTurn(turn, runtime, access);
  }

  async handleMessageDeleted(agentId: string, config: ResolvedAgentConfig, event: MessageDeletedEvent): Promise<void> {
    const threadId = event.threadId;
    if (!threadId) {
      return;
    }

    const previousAuthor = event.previousMessage?.author;
    if (this.skipBotAuthor(agentId, config, previousAuthor)) {
      return;
    }

    const conversation = await this.conversationService.findByPlatformThread(
      config.environmentId,
      config.organizationId,
      config.agentId,
      config.integrationId,
      threadId
    );
    if (!conversation) {
      return;
    }

    const current = event.messageId
      ? await this.conversationService.resolveCurrentMessage(config.environmentId, conversation._id, event.messageId)
      : null;
    const message = stubDeletedMessage(event, current);
    const thread = eventToThread(event, conversation);

    const platformUserId = previousAuthor?.userId ?? current?.senderId;

    // With no author on the event, the stored message says who sent it: its `senderId` is a subscriber id, not a
    // platform user id.
    const storedSenderSubscriberId =
      current?.senderType === ConversationActivitySenderTypeEnum.SUBSCRIBER ? current.senderId : null;
    const resolution: SubscriberResolution | undefined =
      !previousAuthor?.userId && storedSenderSubscriberId
        ? { outcome: 'resolved', subscriberId: storedSenderSubscriberId }
        : await this.resolveEventSubscriber(agentId, config, platformUserId, event.raw, 'message-deleted');

    // Contacts only: a stranger can't change the inbox by deleting a message either.
    const senderSubscriberId = previousAuthor?.userId ? getResolvedSubscriberId(resolution) : storedSenderSubscriberId;
    if (await this.isKeptOutOfAgentInbox(agentId, config, senderSubscriberId)) {
      return;
    }

    const agentEvent = AgentEventEnum.ON_MESSAGE_DELETED;
    const sender = await this.loadTurnSender({ config, conversation, resolution, platformUserId, raw: event.raw });
    const access = await this.decideInboundAccess({
      event: agentEvent,
      config,
      resolution,
      sender,
      emailSenderUnverified: false,
    });

    if (event.messageId) {
      await this.conversationService.deleteInboundMessage({
        conversationId: conversation._id,
        platformMessageId: event.messageId,
        content: event.previousMessage?.text ?? current?.content,
        environmentId: config.environmentId,
        organizationId: config.organizationId,
      });
    }

    if (
      await this.isExistingConversationEventBlocked({
        agentId,
        config,
        conversation,
        thread,
        platformThreadId: threadId,
        mentionMessage: event.previousMessage ?? message,
        postCard: false,
      })
    ) {
      return;
    }

    trackAgentInboundMessage(this.analyticsService, {
      organizationId: config.organizationId,
      environmentId: config.environmentId,
      agentId,
      agentIdentifier: config.agentIdentifier,
      integrationIdentifier: config.integrationIdentifier,
      platform: config.platform,
      conversationId: conversation._id,
      agentEvent,
      isFirstMessageInThread: false,
    });

    const { turn, runtime } = await this.buildExistingConversationTurn({
      agentId,
      config,
      conversation,
      thread,
      platformThreadId: threadId,
      message,
      previousMessage: null,
      event: agentEvent,
      resolution,
      platformUserId,
      raw: event.raw,
      deliveryRevision: 'deleted',
      sender,
    });
    await this.dispatchExistingConversationTurn(turn, runtime, access);
  }

  async handleReaction(agentId: string, config: ResolvedAgentConfig, event: InboundReactionEvent): Promise<void> {
    const threadId = event.thread?.id;
    if (!threadId) {
      this.logger.warn(`[agent:${agentId}] Reaction received without thread context, skipping`);

      return;
    }

    const platformUserId = event.user?.userId;
    if (this.skipBotAuthor(agentId, config, event.user)) {
      return;
    }

    const conversation = await this.conversationService.findByPlatformThread(
      config.environmentId,
      config.organizationId,
      config.agentId,
      config.integrationId,
      threadId
    );

    if (!conversation) {
      return;
    }

    const thread = event.thread ?? ({ id: threadId, channelId: '', isDM: false } as Thread);

    const resolution = await this.resolveEventSubscriber(agentId, config, platformUserId, event.raw, 'reaction');

    // Contacts only: a stranger can't change the inbox by reacting either.
    if (await this.isKeptOutOfAgentInbox(agentId, config, getResolvedSubscriberId(resolution))) {
      return;
    }

    const reaction = await this.recordInboundReaction(config, conversation, event, resolution);

    if (
      await this.isExistingConversationEventBlocked({
        agentId,
        config,
        conversation,
        thread,
        platformThreadId: threadId,
        mentionMessage: null,
        postCard: false,
      })
    ) {
      return;
    }

    trackAgentInboundReaction(this.analyticsService, {
      organizationId: config.organizationId,
      environmentId: config.environmentId,
      agentId,
      agentIdentifier: config.agentIdentifier,
      integrationIdentifier: config.integrationIdentifier,
      platform: config.platform,
      conversationId: conversation._id,
    });

    const sender = await this.loadTurnSender({ config, conversation, resolution, platformUserId, raw: event.raw });
    const { turn, runtime } = await this.buildExistingConversationTurn({
      agentId,
      config,
      conversation,
      thread,
      platformThreadId: threadId,
      message: event.message ?? null,
      turnMessage: null,
      event: AgentEventEnum.ON_REACTION,
      resolution,
      platformUserId,
      raw: event.raw,
      reaction,
      sender,
    });
    await this.dispatchExistingConversationTurn(
      turn,
      runtime,
      await this.decideInboundAccess({
        event: AgentEventEnum.ON_REACTION,
        config,
        resolution,
        sender,
        emailSenderUnverified: false,
      })
    );
  }

  private async recordInboundReaction(
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    event: InboundReactionEvent,
    resolution: SubscriberResolution | undefined
  ): Promise<BridgeReaction> {
    const sourceActivity = await this.conversationService.findSourceActivity(
      config.environmentId,
      conversation._id,
      event.messageId
    );

    if (sourceActivity) {
      const subscriberId = getResolvedSubscriberId(resolution);

      await this.conversationService.persistInboundReaction({
        target: sourceActivity,
        emoji: event.emoji.name,
        added: event.added,
        senderType: subscriberId
          ? ConversationActivitySenderTypeEnum.SUBSCRIBER
          : ConversationActivitySenderTypeEnum.PLATFORM_USER,
        senderId: subscriberId ?? `${config.platform}:${event.user?.userId ?? 'unknown'}`,
        senderName: event.user?.fullName,
        environmentId: config.environmentId,
        organizationId: config.organizationId,
      });
    }

    // A reaction from an admitted sender must not carry what a refused sender wrote.
    if (sourceActivity?.accessRefused) {
      return { emoji: event.emoji.name, added: event.added, messageId: event.messageId };
    }

    let sourceMessageStoredAttachments = extractStoredAttachments(sourceActivity);

    if (!sourceMessageStoredAttachments && event.message?.attachments?.length) {
      sourceMessageStoredAttachments = await this.attachmentStorage.storeInbound(event.message.attachments, {
        organizationId: config.organizationId,
        environmentId: config.environmentId,
        conversationId: String(conversation._id),
        platformMessageId: event.message.id ?? event.messageId ?? `unknown-${Date.now()}`,
        platform: config.platform,
      });
    }

    return {
      emoji: event.emoji.name,
      added: event.added,
      messageId: event.messageId,
      sourceMessage: event.message,
      sourceMessageStoredAttachments: sourceMessageStoredAttachments?.length
        ? sourceMessageStoredAttachments
        : undefined,
    };
  }

  /** Same gate order as `handle`, which runs keyless after it creates the conversation. */
  private async isExistingConversationEventBlocked(params: {
    agentId: string;
    config: ResolvedAgentConfig;
    conversation: ConversationEntity;
    thread: Thread;
    platformThreadId: string;
    /** `null` skips the mention gate. */
    mentionMessage: Message | null;
    postCard: boolean;
  }): Promise<boolean> {
    const { agentId, config, conversation, thread, platformThreadId, mentionMessage, postCard } = params;

    if (mentionMessage) {
      await this.restoreMissingMentionFlag(config, thread, mentionMessage);
      const mentionContext = await this.buildMentionContext(agentId, config, thread, platformThreadId, conversation);

      if (requiresExplicitMention(thread, mentionMessage, mentionContext)) {
        return true;
      }
    }

    if (await this.planLimitGate.maybeBlock(agentId, config, thread, { postCard })) {
      return true;
    }

    return this.maybeStopKeylessInbound(agentId, config, thread, conversation, { postCard });
  }

  private async resolveEventSubscriber(
    agentId: string,
    config: ResolvedAgentConfig,
    platformUserId: string | undefined,
    raw: unknown,
    operation: string
  ): Promise<SubscriberResolution | undefined> {
    if (!platformUserId) {
      return undefined;
    }

    return this.resolveSubscriber({
      agentId,
      config,
      platformUserId,
      raw,
      operation: `resolve-subscriber-${operation}`,
    });
  }

  private async buildExistingConversationTurn(params: {
    agentId: string;
    config: ResolvedAgentConfig;
    conversation: ConversationEntity;
    thread: Thread;
    platformThreadId: string;
    message: Message | null;
    turnMessage?: Message | null;
    previousMessage?: Message | null;
    event: AgentEventEnum;
    resolution: SubscriberResolution | undefined;
    platformUserId?: string;
    raw?: unknown;
    storedAttachments?: StoredAttachment[];
    deliveryRevision?: string;
    reaction?: BridgeReaction;
    sender: InboundSender;
  }): Promise<{ turn: ConversationTurn; runtime: AgentRuntime }> {
    const { agentId, config, conversation, thread, platformThreadId, message, event, resolution } = params;
    const subscriberId = getResolvedSubscriberId(resolution);

    const agent = await this.agentRepository.findOne({ _id: agentId, _environmentId: config.environmentId }, [
      '_id',
      'runtime',
      'managedRuntime',
    ]);
    const { subscriber, context, bridgeUrlOverride, contextLookupFailed } = params.sender;
    const runtime = this.runtimeResolver.resolve(agent);
    const workflowOriginResolution = await this.workflowOriginService.resolve({
      agentId,
      config,
      platformThreadId,
      subscriberId,
      message,
      existingConversation: conversation,
      isDirectMessage: thread.isDM,
    });
    const workflowOrigin = await this.workflowOriginService.resolveForTurn({
      agentId,
      config,
      conversation,
      platformThreadId,
      subscriberId,
      resolution: workflowOriginResolution,
    });

    const turn: ConversationTurn = {
      agentId,
      agent: agent ?? { _id: agentId },
      config,
      conversation,
      subscriber,
      context,
      bridgeUrlOverride,
      contextLookupFailed,
      subscriberResolution: resolution,
      message: params.turnMessage !== undefined ? params.turnMessage : message,
      previousMessage: params.previousMessage,
      event,
      thread,
      platformThreadId,
      platformUserId: params.platformUserId,
      storedAttachments: params.storedAttachments,
      deliveryRevision: params.deliveryRevision,
      reaction: params.reaction,
      workflowOrigin: workflowOrigin ?? undefined,
    };

    return { turn, runtime };
  }

  private async loadTurnSender(params: {
    config: ResolvedAgentConfig;
    conversation: ConversationEntity;
    resolution: SubscriberResolution | undefined;
    platformUserId?: string;
    raw?: unknown;
  }): Promise<InboundSender> {
    const { config, conversation } = params;
    const subscriberId = getResolvedSubscriberId(params.resolution);

    const [subscriber, { context, bridgeUrl, lookupFailed }] = await Promise.all([
      subscriberId
        ? this.subscriberRepository.findBySubscriberId(config.environmentId, subscriberId)
        : Promise.resolve(null),
      this.connectionContextResolver.resolve(
        config,
        params.raw,
        params.platformUserId,
        this.conversationService.getPrimaryChannel(conversation).workspace?.id
      ),
    ]);

    return { subscriber, context, bridgeUrlOverride: bridgeUrl, contextLookupFailed: lookupFailed };
  }

  private async dispatchExistingConversationTurn(
    turn: ConversationTurn,
    runtime: AgentRuntime,
    access: InboundAccess
  ): Promise<void> {
    const { event } = turn;

    if (await this.stopUnlessAdmitted(turn, access)) {
      return;
    }

    if (
      event === AgentEventEnum.ON_REACTION &&
      (await this.replyApprovalInterceptor.tryHandleAsApprovalReaction(turn, runtime))
    ) {
      return;
    }

    await runtime.dispatch(turn);
  }

  async handleAction(
    agentId: string,
    config: ResolvedAgentConfig,
    thread: Thread,
    action: AgentAction,
    userId: string,
    rawEvent?: unknown
  ): Promise<void> {
    // The gate suppresses its reply for link-button actions (e.g. the upgrade
    // card's own CTA) so a blocked click can never spawn another card.
    if (await this.planLimitGate.maybeBlock(agentId, config, thread, { action })) {
      return;
    }

    const actionResolution = await this.resolveSubscriber({
      agentId,
      config,
      platformUserId: userId,
      raw: rawEvent,
      operation: 'resolve-subscriber-action',
    });
    const subscriberId = getResolvedSubscriberId(actionResolution);

    if (await this.isKeptOutOfAgentInbox(agentId, config, subscriberId)) {
      return;
    }

    const participantId = subscriberId ?? `${config.platform}:${userId}`;
    const participantType = subscriberId
      ? ConversationParticipantTypeEnum.SUBSCRIBER
      : ConversationParticipantTypeEnum.PLATFORM_USER;
    const platformThreadId = getActionPlatformThreadId(config.platform, thread, action);

    const existingConversation = await this.conversationService.findByPlatformThread(
      config.environmentId,
      config.organizationId,
      agentId,
      config.integrationId,
      platformThreadId
    );

    const workflowOriginResolution = await this.workflowOriginService.resolve({
      agentId,
      config,
      platformThreadId,
      subscriberId,
      message: null,
      existingConversation,
      isDirectMessage: thread.isDM,
    });

    const conversation = await this.conversationService.createOrGetConversation({
      environmentId: config.environmentId,
      organizationId: config.organizationId,
      agentId,
      platform: config.platform,
      integrationId: config.integrationId,
      platformThreadId,
      participantId,
      participantType,
      platformUserId: userId,
      firstMessageText: `[action:${action.id}]`,
      isDirectMessage: thread.isDM,
      workspaceId: inboundWorkspaceIdOf(config.platform, rawEvent),
      notificationId: workflowOriginResolution?.notificationId,
      contextKeys:
        config.platform === AgentPlatformEnum.WEB_CHAT
          ? ((rawEvent as WebChatRawMessage | undefined)?.contextKeys ?? [])
          : undefined,
    });

    // Tapping "View message" on the WhatsApp first message opens the window: what waited goes out now.
    await this.whatsAppHeldRelease.release({
      agentId,
      config,
      subscriberId,
      platformUserId: userId,
      conversationId: conversation._id,
    });

    const workflowOrigin = await this.workflowOriginService.resolveForTurn({
      agentId,
      config,
      conversation,
      platformThreadId,
      subscriberId,
      resolution: workflowOriginResolution,
    });

    trackAgentInboundAction(this.analyticsService, {
      organizationId: config.organizationId,
      environmentId: config.environmentId,
      agentId,
      agentIdentifier: config.agentIdentifier,
      integrationIdentifier: config.integrationIdentifier,
      platform: config.platform,
      conversationId: conversation._id,
      actionId: action.id,
    });

    // Link buttons open a URL client-side; the SDK still emits an action for the
    // click but there is nothing to handle server-side. Swallow it for every runtime.
    if (isLinkButtonActionId(action.id)) {
      return;
    }

    const [subscriber, agent] = await Promise.all([
      subscriberId
        ? this.subscriberRepository.findBySubscriberId(config.environmentId, subscriberId)
        : Promise.resolve(null),
      this.agentRepository.findOne({ _id: agentId, _environmentId: config.environmentId }, [
        '_id',
        'runtime',
        'managedRuntime',
      ]),
    ]);

    const actorType =
      participantType === ConversationParticipantTypeEnum.SUBSCRIBER
        ? ConversationActivitySenderTypeEnum.SUBSCRIBER
        : ConversationActivitySenderTypeEnum.PLATFORM_USER;
    const identifier = this.readActionIdempotencyKey(rawEvent);

    // Everything else (incl. mcp-approval:* for managed) routes through the runtime,
    // which owns its own action semantics.
    const {
      context,
      bridgeUrl: bridgeUrlOverride,
      lookupFailed: contextLookupFailed,
    } = await this.connectionContextResolver.resolve(config, rawEvent, userId);
    const sender: InboundSender = { subscriber, context, bridgeUrlOverride, contextLookupFailed };

    const runtime = this.runtimeResolver.resolve(agent);
    const turn: ConversationTurn = {
      agentId,
      agent: agent ?? { _id: agentId },
      config,
      conversation,
      ...sender,
      subscriberResolution: actionResolution,
      message: null,
      event: AgentEventEnum.ON_ACTION,
      thread,
      platformThreadId,
      platformUserId: userId,
      action,
      actionRaw: rawEvent,
      workflowOrigin: workflowOrigin ?? undefined,
    };

    const access = await this.decideInboundAccess({
      event: AgentEventEnum.ON_ACTION,
      config,
      resolution: actionResolution,
      sender,
      emailSenderUnverified: false,
    });
    if (await this.stopUnlessAdmitted(turn, access)) {
      return;
    }

    await this.recordNonApprovalActionAccept(conversation, config, action, identifier);

    if (await this.humanConversationInbound.tryHandleAction(turn)) {
      return;
    }

    // Record the tool-approval verdict on the transcript, but only when the HITL
    // path did not already settle a `HumanInteraction` for this click — a settled
    // row persists the decision through its resume chain, so writing here too
    // would double-record the verdict.
    if (!turn.toolApprovalSettledByHitl) {
      await this.recordApprovalVerdict(
        conversation,
        config,
        action,
        actorType,
        participantId,
        subscriber?.firstName?.trim() || subscriber?.subscriberId || participantId,
        identifier
      );
    }

    await runtime.dispatch(turn);
  }

  /**
   * Normalise an approval-card click into a verdict. Self-hosted and managed
   * cards use distinct action-id grammars (`tool-approval:*` vs
   * `mcp-approval:*` / `direct-approval:*`), so they never collide; non-approval
   * actions return `null` and are skipped.
   */
  private parseApprovalVerdict(
    actionId: string | undefined
  ): { approvalId: string; approved: boolean; toolName?: string } | null {
    const selfHosted = parseApprovalActionId(actionId);
    if (selfHosted) {
      return { approvalId: selfHosted.approvalId, approved: selfHosted.approved };
    }

    const managed = parseToolApprovalActionId(actionId);
    if (managed) {
      const toolName = managed.trust?.scope === 'tool' ? managed.trust.toolName : undefined;

      return { approvalId: managed.toolUseId, approved: managed.approved, toolName };
    }

    return null;
  }

  private readActionIdempotencyKey(rawEvent: unknown): string | undefined {
    if (!rawEvent || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) {
      return undefined;
    }

    const key = (rawEvent as { idempotencyKey?: unknown }).idempotencyKey;
    if (typeof key !== 'string') {
      return undefined;
    }

    const trimmed = key.trim();

    return isValidActionIdempotencyKey(trimmed) ? trimmed : undefined;
  }

  private async recordNonApprovalActionAccept(
    conversation: ConversationEntity,
    config: ResolvedAgentConfig,
    action: AgentAction,
    identifier?: string
  ): Promise<void> {
    if (!identifier || this.parseApprovalVerdict(action.id)) {
      return;
    }

    try {
      await this.conversationService.persistInboundActionAccept({
        conversationId: conversation._id,
        channel: this.conversationService.getPrimaryChannel(conversation),
        agentIdentifier: config.agentIdentifier,
        environmentId: config.environmentId,
        organizationId: config.organizationId,
        identifier,
        actionId: action.id,
      });
    } catch (err) {
      this.logger.warn(err, `[agent:${config.agentIdentifier}] Failed to persist inbound action accept`);
      captureAgentWarning(err, {
        component: 'inbound-turn-handler',
        operation: 'persist-inbound-action-accept',
        agentIdentifier: config.agentIdentifier,
      });
    }
  }

  private async recordApprovalVerdict(
    conversation: ConversationEntity,
    config: ResolvedAgentConfig,
    action: AgentAction,
    actorType: ConversationActivitySenderTypeEnum.SUBSCRIBER | ConversationActivitySenderTypeEnum.PLATFORM_USER,
    actorId: string,
    actorName: string,
    identifier?: string
  ): Promise<void> {
    const verdict = this.parseApprovalVerdict(action.id);
    if (!verdict) {
      return;
    }

    try {
      await this.conversationService.persistToolApprovalDecision({
        conversationId: conversation._id,
        channel: this.conversationService.getPrimaryChannel(conversation),
        agentIdentifier: config.agentIdentifier,
        approvalId: verdict.approvalId,
        approved: verdict.approved,
        toolName: verdict.toolName,
        actorType,
        actorId,
        actorName,
        environmentId: config.environmentId,
        organizationId: config.organizationId,
        ...(identifier ? { identifier } : {}),
      });
    } catch (err) {
      // A failed transcript write must never drop the click — the runtime still
      // receives onAction and can resolve the card.
      this.logger.warn(err, `[agent:${config.agentIdentifier}] Failed to persist tool-approval decision`);
      captureAgentWarning(err, {
        component: 'inbound-turn-handler',
        operation: 'persist-tool-approval-decision',
        agentIdentifier: config.agentIdentifier,
      });
    }
  }
}

function eventToThread(event: MessageDeletedEvent, conversation: ConversationEntity): Thread {
  // Conversations created before `isDirectMessage` was recorded count as DMs so the reply-policy gate fails open.
  return { id: event.threadId, channelId: event.channelId, isDM: conversation.isDirectMessage !== false } as Thread;
}

/** A stored message's text as the agent may read it: never refused text, never a refused edit's text. */
function agentVisibleText(stored: ConversationActivityEntity | null, platformText: string | undefined): string {
  if (!stored) {
    return platformText ?? '';
  }

  return stored.accessRefused ? '' : stored.content;
}

/**
 * A platform message cut down to the text the agent may read. The platform's formatting, attachments and raw
 * payload are dropped: they can belong to a refused version the stored text replaces.
 */
function withText(message: Message, text: string): Message {
  return { id: message.id, text, author: message.author, metadata: message.metadata } as Message;
}

function stubDeletedMessage(event: MessageDeletedEvent, existing: ConversationActivityEntity | null): Message {
  const text = agentVisibleText(existing, event.previousMessage?.text);

  if (event.previousMessage) {
    return withText(event.previousMessage, text);
  }

  return {
    id: event.messageId,
    text,
    author: {
      userId: existing?.senderId ?? '',
      fullName: existing?.senderName ?? '',
      userName: existing?.senderName ?? '',
      isBot: false,
    },
    metadata: { dateSent: existing?.createdAt ? new Date(existing.createdAt) : (event.deletedAt ?? new Date()) },
  } as Message;
}
