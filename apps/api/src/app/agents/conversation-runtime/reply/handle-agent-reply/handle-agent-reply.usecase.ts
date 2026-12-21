import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, FeatureFlagsService, PinoLogger } from '@novu/application-generic';
import {
  AgentRepository,
  ConversationChannel,
  ConversationEntity,
  ConversationParticipantTypeEnum,
  ConversationStatusEnum,
  HumanInteractionEntity,
  SubscriberRepository,
} from '@novu/dal';
import type { HumanSignal, SentMessageInfo, ToolResult, TriggerSignal } from '@novu/framework/internal';
import { buildToolApprovalRequestId, FeatureFlagsKeysEnum, HumanInteractionKindEnum } from '@novu/shared';
import { ParseEventRequest } from '../../../../events/usecases/parse-event-request';
import { CreateConversationInteractionCommand } from '../../../../human/usecases/create-conversation-interaction/create-conversation-interaction.command';
import { CreateConversationInteraction } from '../../../../human/usecases/create-conversation-interaction/create-conversation-interaction.usecase';
import { AgentConfigResolver, ResolvedAgentConfig } from '../../../channels/agent-config-resolver.service';
import { agentPausedError } from '../../../human-relay/agent-paused.error';
import { trackAgentReplyProcessed } from '../../../shared/analytics/agent-analytics';
import type {
  EditPayloadDto,
  ReplyContentDto,
  ToolApprovalRequestPayloadDto,
} from '../../../shared/dtos/agent-reply-payload.dto';
import { AgentEventEnum } from '../../../shared/enums/agent-event.enum';
import {
  AgentPlatformEnum,
  usesProtocolEventApprovals,
  usesReplyBasedApprovals,
} from '../../../shared/enums/agent-platform.enum';
import { adaptApprovalContentForReplyBasedPlatform } from '../../../shared/tool-approval/reply-based-approval';
import {
  buildSelfHostedApprovalCard,
  type SelfHostedApprovalDescriptor,
} from '../../../shared/tool-approval/self-hosted-approval';
import { InboundAckService } from '../../ack/inbound-ack.service';
import { AgentConversationService } from '../../conversation/agent-conversation.service';
import { ConversationActivationService } from '../../conversation/conversation-activation.service';
import { OutboundGateway } from '../../egress/outbound.gateway';
import type { SlackNativeDelivery } from '../../egress/slack-native-delivery';
import { BridgeExecutorService } from '../../runtime/bridge-executor.service';
import { buildAgentPlatformContext, buildEmailPlatformContext } from '../../runtime/build-platform-context.util';
import { HandleAgentReplyCommand } from './handle-agent-reply.command';
import {
  assertValidReplyCommand,
  collectReplyAnalytics,
  commandHasAny,
  dispatchTriggerSignals,
  hitlToolApprovalCard,
  normalizeMetadataOps,
} from './handle-agent-reply.helpers';

const SELF_HOSTED_TURN_ERROR_MARKDOWN =
  '*Something went wrong while processing your message. Please try again in a moment.*';

/** How a `toolApprovalRequest` was handled, driving the reply-delivery and card-linking decisions. */
type ToolApprovalOutcome = {
  /** Persisted `tool_approval_request` activity id, linked to the delivered card. */
  activityId?: string;
  /** HITL interaction row, when the tool gate is routed through the human-approve path. */
  interaction?: HumanInteractionEntity;
  /** Fail-closed: the HITL row could not be created, so the approval card must not be posted. */
  suppressReplyCard: boolean;
  /** The free-tier outbound limit was already asserted while creating the HITL row. */
  outboundGated: boolean;
};

@Injectable()
export class HandleAgentReply {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly subscriberRepository: SubscriberRepository,
    private readonly bridgeExecutor: BridgeExecutorService,
    private readonly agentConfigResolver: AgentConfigResolver,
    private readonly conversationService: AgentConversationService,
    private readonly logger: PinoLogger,
    private readonly parseEventRequest: ParseEventRequest,
    private readonly analyticsService: AnalyticsService,
    private readonly outboundGateway: OutboundGateway,
    private readonly inboundAck: InboundAckService,
    private readonly conversationActivation: ConversationActivationService,
    private readonly createConversationInteraction: CreateConversationInteraction,
    private readonly featureFlagsService: FeatureFlagsService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: HandleAgentReplyCommand): Promise<SentMessageInfo | null> {
    assertValidReplyCommand(command);

    if (command.error) {
      return this.deliverSelfHostedTurnError(command);
    }

    const conversation = await this.requireConversation(command);
    const channel = this.conversationService.getPrimaryChannel(conversation);
    const agentName = await this.resolveValidatedAgentNameForDelivery(command, conversation);

    if (command.typing) {
      await this.deliverTyping(command, conversation, channel, command.typing);
    }

    if (command.edit) {
      return this.deliverEdit(command, conversation, channel, command.edit, agentName);
    }

    if (command.plan) {
      return this.deliverPlan(command, conversation, channel, command.plan);
    }

    return this.completeReplyTurn(command, conversation, channel, agentName);
  }

  private async requireConversation(command: HandleAgentReplyCommand): Promise<ConversationEntity> {
    const conversation = await this.conversationService.getConversation(
      command.conversationId,
      command.environmentId,
      command.organizationId
    );
    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    return conversation;
  }

  private async completeReplyTurn(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    agentName?: string
  ): Promise<SentMessageInfo | null> {
    const needsConfig = commandHasAny(command, ['reply', 'resolve', 'signals', 'toolApprovalRequest']);
    const config = needsConfig
      ? await this.agentConfigResolver.resolve(conversation._agentId, command.integrationIdentifier)
      : null;

    // Persist tool results before the reply so the ledger reads
    // tool-call → tool-result → assistant text in transcript order.
    if (command.toolResults?.length) {
      await this.persistToolResults(command, conversation, channel, command.toolResults);
    }

    const toolApproval = await this.resolveToolApproval(command, conversation, channel, agentName);
    const replyInfo = await this.deliverApprovedReply(command, conversation, channel, agentName, toolApproval);

    let postedHumanSignal = false;
    if (command.signals?.length) {
      postedHumanSignal = await this.executeSignals(command, conversation, channel, command.signals);
    }

    if (this.shouldRecordPostedOutbound(command, toolApproval, postedHumanSignal)) {
      await this.recordPostedOutbound(command, conversation, channel, config);
    }

    await this.applyMessageMutations(command, conversation, channel, agentName, config);
    await this.filterWritesAfterResolve(command, conversation);
    this.trackProcessed(command);

    return replyInfo ?? null;
  }

  /**
   * Tool results and signals that reach a conversation already resolved, such as those its onResolve handler sends
   * back, come after the resolve filter ran, so the conversation is filtered again.
   */
  private async filterWritesAfterResolve(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity
  ): Promise<void> {
    if (
      conversation.status !== ConversationStatusEnum.RESOLVED ||
      !commandHasAny(command, ['toolResults', 'signals'])
    ) {
      return;
    }

    await this.conversationService.filterResolvedConversation({
      conversationId: conversation._id,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });
  }

  private shouldRecordPostedOutbound(
    command: HandleAgentReplyCommand,
    toolApproval: ToolApprovalOutcome,
    postedHumanSignal: boolean
  ): boolean {
    const hitlMessageId = toolApproval.interaction?.deliveries?.[0]?.platformMessageId;
    const shouldDeliverReply = Boolean(command.reply) && !toolApproval.suppressReplyCard && !hitlMessageId;

    return shouldDeliverReply || Boolean(toolApproval.interaction) || (postedHumanSignal && !command.reply);
  }

  private async deliverApprovedReply(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    agentName: string | undefined,
    toolApproval: ToolApprovalOutcome
  ): Promise<SentMessageInfo | undefined> {
    const reply = command.reply;
    const hitlMessageId = toolApproval.interaction?.deliveries?.[0]?.platformMessageId;
    const shouldDeliverReply = Boolean(reply) && !toolApproval.suppressReplyCard && !hitlMessageId;

    if (reply && shouldDeliverReply) {
      if (!toolApproval.outboundGated) {
        await this.assertOutboundWithinLimitUnlessSystemGenerated(command, conversation, channel);
      }

      const replyInfo = this.isProtocolOnlyApprovalCard(channel.platform, command)
        ? undefined
        : await this.deliverMessage(command, conversation, channel, reply, agentName);

      if (toolApproval.activityId && replyInfo) {
        await this.linkToolApprovalRequestCard(command, conversation, toolApproval.activityId, replyInfo.messageId);
      }

      return replyInfo;
    }

    if (toolApproval.activityId && hitlMessageId) {
      await this.linkToolApprovalRequestCard(command, conversation, toolApproval.activityId, hitlMessageId);
    }

    return undefined;
  }

  private async applyMessageMutations(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    agentName: string | undefined,
    config: ResolvedAgentConfig | null
  ): Promise<void> {
    if (command.addReactions?.length) {
      await Promise.allSettled(
        command.addReactions.map((reaction) =>
          this.outboundGateway.reactToMessage(
            conversation._agentId,
            command.integrationIdentifier,
            channel.platformThreadId,
            reaction.messageId,
            reaction.emojiName,
            channel.workspace?.id
          )
        )
      );
    }

    if (command.deleteMessages?.length) {
      await Promise.allSettled(
        command.deleteMessages.map((deletion) =>
          this.outboundGateway.deleteInConversation(
            conversation._agentId,
            command.integrationIdentifier,
            channel.platformThreadId,
            deletion.messageId,
            channel.workspace?.id,
            {
              conversationId: conversation._id,
              channel,
              agentIdentifier: command.agentIdentifier,
              agentName,
              environmentId: command.environmentId,
              organizationId: command.organizationId,
            }
          )
        )
      );
    }

    if (command.resolve && config) {
      await this.resolveConversation(command, config, conversation, channel, command.resolve);
    }
  }

  private trackProcessed(command: HandleAgentReplyCommand): void {
    const analytics = collectReplyAnalytics(command);

    trackAgentReplyProcessed(this.analyticsService, {
      userId: command.userId,
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      agentIdentifier: command.agentIdentifier,
      conversationId: command.conversationId,
      integrationIdentifier: command.integrationIdentifier,
      ...analytics,
    });
  }

  private async deliverSelfHostedTurnError(command: HandleAgentReplyCommand): Promise<SentMessageInfo | null> {
    const conversation = await this.conversationService.getConversation(
      command.conversationId,
      command.environmentId,
      command.organizationId
    );
    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    const channel = this.conversationService.getPrimaryChannel(conversation);
    const agentName = await this.resolveValidatedAgentNameForDelivery(command, conversation);

    this.logger.warn(
      { conversationId: command.conversationId, agentIdentifier: command.agentIdentifier },
      'Self-hosted bridge reported turn error'
    );

    const config = await this.agentConfigResolver.resolve(conversation._agentId, command.integrationIdentifier);

    const replyInfo = await this.deliverMessage(
      command,
      conversation,
      channel,
      { markdown: SELF_HOSTED_TURN_ERROR_MARKDOWN },
      agentName
    );

    if (config && !config.isManaged) {
      void this.inboundAck.onBridgeReplyDelivered({
        agentId: conversation._agentId,
        config,
        platformThreadId: channel.platformThreadId,
        firstPlatformMessageId: channel.firstPlatformMessageId,
      });
    }

    trackAgentReplyProcessed(this.analyticsService, {
      userId: command.userId,
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      agentIdentifier: command.agentIdentifier,
      conversationId: command.conversationId,
      integrationIdentifier: command.integrationIdentifier,
      actions: ['turn_error'],
      triggerSignalCount: 0,
      metadataSignalCount: 0,
      reactionCount: 0,
    });

    return replyInfo ?? null;
  }

  private async resolveValidatedAgentNameForDelivery(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity
  ): Promise<string | undefined> {
    const agent = await this.agentRepository.findOne(
      {
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        identifier: command.agentIdentifier,
      },
      { _id: 1, name: 1, identifier: 1, runtime: 1, pausedAt: 1 }
    );

    if (!agent) {
      throw new NotFoundException('Agent not found');
    }

    if (String(agent._id) !== conversation._agentId) {
      throw new ForbiddenException('Agent identifier does not match this conversation');
    }

    // An Agent Inbox agent sends through its own endpoints; while its operator has paused it, nothing goes
    // out through this route either.
    if (agent.runtime === 'human_relay' && agent.pausedAt) {
      throw agentPausedError(agent.pausedAt);
    }

    return agent.name;
  }

  /**
   * Web Chat already emits the approval card as a protocol event, so a
   * toolApprovalCard-only reply must not also post a portable card.
   */
  private isProtocolOnlyApprovalCard(platform: string, command: HandleAgentReplyCommand): boolean {
    return (
      usesProtocolEventApprovals(platform) &&
      !!command.toolApprovalRequest &&
      !!command.reply?.toolApprovalCard &&
      command.reply.markdown === undefined &&
      command.reply.card === undefined
    );
  }

  private async recordPostedOutbound(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    config: ResolvedAgentConfig | null
  ): Promise<void> {
    if (!command.isSystemGenerated) {
      await this.registerConversationEngagement(command, conversation, channel);
    }

    this.ackBridgeReplyIfNeeded(conversation, channel, config);
  }

  /**
   * Free-tier short-circuit: an agent-initiated post that would start a new
   * active conversation is rejected once the included limit is reached
   * (covers proactive/outbound-only threads). Posts inside an already-counted
   * conversation pass through. System-generated copy (e.g. runtime error
   * notices) always delivers and never counts.
   */
  private async assertOutboundWithinLimitUnlessSystemGenerated(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel
  ): Promise<void> {
    if (command.isSystemGenerated) {
      return;
    }

    await this.conversationActivation.assertOutboundWithinLimit({
      conversation,
      platform: channel.platform as AgentPlatformEnum,
      organizationId: command.organizationId,
    });
  }

  private ackBridgeReplyIfNeeded(
    conversation: ConversationEntity,
    channel: ConversationChannel,
    config: ResolvedAgentConfig | null
  ): void {
    if (!config || config.isManaged) {
      return;
    }

    void this.inboundAck.onBridgeReplyDelivered({
      agentId: conversation._agentId,
      config,
      platformThreadId: channel.platformThreadId,
      firstPlatformMessageId: channel.firstPlatformMessageId,
    });
  }

  /**
   * Counts the active conversation for an agent-initiated reply. Idempotent per
   * activation (a reply following a counted inbound dispatch only slides the
   * rolling window). Fail-soft — billing accounting must never fail a delivered
   * reply.
   */
  private async registerConversationEngagement(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel
  ): Promise<void> {
    try {
      await this.conversationActivation.registerEngagement({
        conversation,
        platform: channel.platform as AgentPlatformEnum,
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        agentId: conversation._agentId,
      });
    } catch (err) {
      this.logger.warn(
        err,
        `[agent:${command.agentIdentifier}] Failed to register active-conversation engagement for reply`
      );
    }
  }

  private async deliverMessage(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    content: ReplyContentDto,
    agentName?: string
  ): Promise<SentMessageInfo> {
    const resolved = this.resolveReplyDelivery(command, channel, content);

    return this.outboundGateway.deliver(
      {
        agentId: conversation._agentId,
        integrationIdentifier: command.integrationIdentifier,
        platform: channel.platform,
        platformThreadId: channel.platformThreadId,
        workspaceId: channel.workspace?.id,
      },
      resolved.content,
      {
        conversationId: conversation._id,
        channel,
        agentIdentifier: command.agentIdentifier,
        agentName,
        activityIdentifier: command.activityIdentifier,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        mcpConnection: command.mcpConnection,
      },
      {
        slackNative: resolved.slackNative,
        quoteReply: command.quoteReply,
        replacePlatformMessageId: command.replacePlatformMessageId,
      }
    );
  }

  private async deliverEdit(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    edit: EditPayloadDto,
    agentName?: string
  ): Promise<SentMessageInfo> {
    return this.outboundGateway.edit(
      {
        agentId: conversation._agentId,
        integrationIdentifier: command.integrationIdentifier,
        platform: channel.platform,
        platformThreadId: channel.platformThreadId,
        workspaceId: channel.workspace?.id,
      },
      edit.messageId,
      edit.content,
      {
        conversationId: conversation._id,
        channel,
        agentIdentifier: command.agentIdentifier,
        agentName,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      },
      { slackNative: command.slackNative }
    );
  }

  private async deliverPlan(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    plan: NonNullable<HandleAgentReplyCommand['plan']>
  ): Promise<SentMessageInfo | null> {
    if (plan.messageId) {
      await this.outboundGateway.editPlanObject(
        conversation._agentId,
        command.integrationIdentifier,
        channel.platform,
        channel.platformThreadId,
        plan.messageId,
        plan.model,
        plan.phase,
        channel.workspace?.id
      );

      return { messageId: plan.messageId, platformThreadId: channel.platformThreadId };
    }

    return this.outboundGateway.postPlanObject(
      conversation._agentId,
      command.integrationIdentifier,
      channel.platform,
      channel.platformThreadId,
      plan.model,
      plan.phase,
      channel.workspace?.id
    );
  }

  private async deliverTyping(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    typing: NonNullable<HandleAgentReplyCommand['typing']>
  ): Promise<void> {
    try {
      if (typing === 'stop') {
        await this.outboundGateway.stopTypingInConversation(
          conversation._agentId,
          command.integrationIdentifier,
          channel.platformThreadId,
          channel.workspace?.id
        );

        return;
      }

      await this.outboundGateway.startTypingInConversation(
        conversation._agentId,
        command.integrationIdentifier,
        channel.platformThreadId,
        typing.status ?? 'Thinking...',
        channel.workspace?.id
      );
    } catch (err) {
      this.logger.warn(err, `[agent:${command.agentIdentifier}] Failed to set typing status`);
    }
  }

  private async executeSignals(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    signals: HandleAgentReplyCommand['signals']
  ): Promise<boolean> {
    const rawMetadata = (signals ?? []).filter((s) => s.type === 'metadata') as Array<{
      type: 'metadata';
      action?: string;
      key?: string;
      value?: unknown;
    }>;

    if (rawMetadata.length) {
      const ops = normalizeMetadataOps(rawMetadata);
      await this.conversationService.updateMetadata({
        conversationId: conversation._id,
        channel,
        currentMetadata: conversation.metadata ?? {},
        ops,
        agentIdentifier: command.agentIdentifier,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      });
    }

    const triggerSignals = (signals ?? []).filter((s): s is TriggerSignal => s.type === 'trigger');
    if (triggerSignals.length) {
      await dispatchTriggerSignals(
        {
          parseEventRequest: this.parseEventRequest,
          conversationService: this.conversationService,
          logger: this.logger,
        },
        command,
        conversation,
        channel,
        triggerSignals
      );
    }

    const humanSignals = (signals ?? []).filter((s): s is HumanSignal => s.type === 'human');
    if (humanSignals.length) {
      return this.executeHumanSignals(command, conversation, channel, humanSignals);
    }

    return false;
  }

  private async executeHumanSignals(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    signals: HumanSignal[]
  ): Promise<boolean> {
    const isEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_AGENT_HUMAN_HITL_ENABLED,
      defaultValue: false,
      organization: { _id: command.organizationId },
      environment: { _id: command.environmentId },
    });

    if (!isEnabled) {
      this.logger.warn(
        { agentIdentifier: command.agentIdentifier, count: signals.length },
        `[agent:${command.agentIdentifier}] Skipping human signals — IS_AGENT_HUMAN_HITL_ENABLED is off`
      );

      return false;
    }

    await this.assertOutboundWithinLimitUnlessSystemGenerated(command, conversation, channel);

    let posted = false;
    for (const signal of signals) {
      try {
        await this.createConversationInteraction.execute(
          CreateConversationInteractionCommand.create({
            userId: command.userId,
            environmentId: command.environmentId,
            organizationId: command.organizationId,
            conversation,
            channel,
            agentIdentifier: command.agentIdentifier,
            integrationIdentifier: command.integrationIdentifier,
            kind: signal.kind as HumanInteractionKindEnum,
            requestId: signal.requestId,
            card: signal.card,
            ...(signal.actionIdentifier ? { actionIdentifier: signal.actionIdentifier } : {}),
            from: signal.from,
            ttlSeconds: signal.ttlSeconds,
            to: signal.to,
          })
        );
        posted = true;
      } catch (err) {
        this.logger.warn(
          { err, agentIdentifier: command.agentIdentifier, kind: signal.kind, requestId: signal.requestId },
          `[agent:${command.agentIdentifier}] Failed to create human interaction (${signal.kind})`
        );
      }
    }

    return posted;
  }

  private async isHumanHitlEnabled(command: HandleAgentReplyCommand): Promise<boolean> {
    return this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_AGENT_HUMAN_HITL_ENABLED,
      defaultValue: false,
      organization: { _id: command.organizationId },
      environment: { _id: command.environmentId },
    });
  }

  /**
   * Persist a `toolApprovalRequest` and decide how its card is delivered: the HITL
   * human-approve path (when enabled) or the legacy transcript-only request. The
   * returned outcome makes the downstream reply/skip/link decisions explicit.
   */
  private async resolveToolApproval(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    agentName?: string
  ): Promise<ToolApprovalOutcome> {
    if (!command.toolApprovalRequest) {
      return { suppressReplyCard: false, outboundGated: false };
    }

    const hitlEnabled = await this.isHumanHitlEnabled(command);
    if (!hitlEnabled) {
      const activityId = await this.persistToolApprovalRequest(
        command,
        conversation,
        channel,
        command.toolApprovalRequest
      );

      return { activityId, suppressReplyCard: false, outboundGated: false };
    }

    await this.assertOutboundWithinLimitUnlessSystemGenerated(command, conversation, channel);
    const created = await this.createHitlToolApproval(
      command,
      conversation,
      channel,
      command.toolApprovalRequest,
      agentName
    );
    if (!created) {
      // Fail closed: do not post the approval card when the HITL row cannot be created.
      return { suppressReplyCard: true, outboundGated: true };
    }

    return {
      activityId: created.activityId,
      interaction: created.interaction,
      suppressReplyCard: false,
      outboundGated: true,
    };
  }

  private async createHitlToolApproval(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    request: ToolApprovalRequestPayloadDto,
    agentName?: string
  ): Promise<{ interaction: HumanInteractionEntity; activityId?: string } | undefined> {
    const delivery = this.resolveHitlDelivery(command, channel, request);

    let interaction: HumanInteractionEntity;
    try {
      interaction = await this.createConversationInteraction.execute(
        CreateConversationInteractionCommand.create({
          userId: command.userId,
          environmentId: command.environmentId,
          organizationId: command.organizationId,
          conversation,
          channel,
          agentIdentifier: command.agentIdentifier,
          integrationIdentifier: command.integrationIdentifier,
          kind: HumanInteractionKindEnum.APPROVE,
          requestId: buildToolApprovalRequestId(request.approvalId),
          card: hitlToolApprovalCard(command, request, delivery),
          from: request.from,
          ttlSeconds: request.ttlSeconds,
          to: request.to,
          ...(delivery.skipDelivery
            ? { skipDelivery: true }
            : {
                slackNative: delivery.slackNative,
                agentName,
              }),
        })
      );
    } catch (err) {
      this.logger.warn(
        { err, agentIdentifier: command.agentIdentifier, approvalId: request.approvalId },
        `[agent:${command.agentIdentifier}] Failed to create HITL tool-approval interaction`
      );

      return undefined;
    }

    const activityId = await this.persistToolApprovalRequest(command, conversation, channel, request);

    return { interaction, activityId };
  }

  private resolveHitlDelivery(
    command: HandleAgentReplyCommand,
    channel: ConversationChannel,
    request: ToolApprovalRequestPayloadDto
  ): { skipDelivery: true } | { skipDelivery: false; content: ReplyContentDto; slackNative?: SlackNativeDelivery } {
    if (this.shouldSkipHitlPlatformDelivery(channel.platform, command)) {
      return { skipDelivery: true };
    }

    if (command.reply) {
      const resolved = this.resolveReplyDelivery(command, channel, command.reply);

      return { skipDelivery: false, content: resolved.content, slackNative: resolved.slackNative };
    }

    const built = buildSelfHostedApprovalCard({}, request);
    const content = usesReplyBasedApprovals(channel.platform)
      ? adaptApprovalContentForReplyBasedPlatform(built.content)
      : built.content;

    return { skipDelivery: false, content, slackNative: built.slackNative };
  }

  private shouldSkipHitlPlatformDelivery(platform: string, command: HandleAgentReplyCommand): boolean {
    if (!usesProtocolEventApprovals(platform)) {
      return false;
    }

    const reply = command.reply;
    if (!reply) {
      return true;
    }

    return !!reply.toolApprovalCard && reply.markdown === undefined && reply.card === undefined;
  }

  private resolveReplyDelivery(
    command: HandleAgentReplyCommand,
    channel: ConversationChannel,
    content: ReplyContentDto
  ): { content: ReplyContentDto; slackNative?: SlackNativeDelivery } {
    let deliverContent = content;
    let slackNative = command.slackNative;

    if (content.toolApprovalCard) {
      if (!command.toolApprovalRequest) {
        throw new BadRequestException('toolApprovalCard reply requires an accompanying toolApprovalRequest');
      }

      const built = buildSelfHostedApprovalCard(
        content.toolApprovalCard as SelfHostedApprovalDescriptor,
        command.toolApprovalRequest
      );
      deliverContent = built.content;
      slackNative = built.slackNative;
    }

    if (command.toolApprovalRequest && usesReplyBasedApprovals(channel.platform)) {
      deliverContent = adaptApprovalContentForReplyBasedPlatform(deliverContent);
    }

    return { content: deliverContent, slackNative };
  }

  private async persistToolApprovalRequest(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    request: ToolApprovalRequestPayloadDto
  ): Promise<string | undefined> {
    try {
      const activity = await this.conversationService.persistToolApprovalRequest({
        conversationId: conversation._id,
        channel,
        agentIdentifier: command.agentIdentifier,
        approvalId: request.approvalId,
        toolCallId: request.toolCallId,
        toolName: request.name,
        input: request.input,
        approveActionId: request.approveActionId,
        denyActionId: request.denyActionId,
        mcpServerName: request.mcpServerName,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      });

      return activity._id;
    } catch (err) {
      this.logger.warn(
        { err, agentIdentifier: command.agentIdentifier, approvalId: request.approvalId },
        `[agent:${command.agentIdentifier}] Failed to persist tool-approval-request activity`
      );

      return undefined;
    }
  }

  private async linkToolApprovalRequestCard(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    activityId: string,
    platformMessageId: string
  ): Promise<void> {
    try {
      await this.conversationService.linkToolApprovalRequestCard({
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        conversationId: conversation._id,
        activityId,
        platformMessageId,
      });
    } catch (err) {
      this.logger.warn(
        { err, agentIdentifier: command.agentIdentifier, activityId, platformMessageId },
        `[agent:${command.agentIdentifier}] Failed to link tool-approval card message`
      );
    }
  }

  private async persistToolResults(
    command: HandleAgentReplyCommand,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    toolResults: ToolResult[]
  ): Promise<void> {
    for (const toolResult of toolResults) {
      try {
        await this.conversationService.persistToolResult({
          conversationId: conversation._id,
          channel,
          agentIdentifier: command.agentIdentifier,
          toolCallId: toolResult.toolCallId,
          toolName: toolResult.toolName,
          output: toolResult.output,
          preview: toolResult.preview,
          environmentId: command.environmentId,
          organizationId: command.organizationId,
        });
      } catch (err) {
        this.logger.warn(
          { err, agentIdentifier: command.agentIdentifier, toolCallId: toolResult.toolCallId },
          `[agent:${command.agentIdentifier}] Failed to persist tool-result activity for ${toolResult.toolCallId}`
        );
      }
    }
  }

  private async resolveConversation(
    command: HandleAgentReplyCommand,
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    channel: ConversationChannel,
    options: { summary?: string }
  ): Promise<void> {
    // onResolve is delivery, so it gets the real values: the filter runs once the onResolve call has them.
    await this.conversationService.resolveConversation(
      {
        conversationId: conversation._id,
        channel,
        agentIdentifier: command.agentIdentifier,
        summary: options.summary,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
      },
      { skipSensitiveFieldFilter: true }
    );

    this.reactOnResolve(config, conversation, channel).catch((err) => {
      this.logger.warn(err, `[agent:${command.agentIdentifier}] Failed to add resolve reaction`);
    });

    void this.fireOnResolveThenFilter(command, config, conversation, channel);
  }

  /**
   * `BridgeExecutorService.execute` resolves once the onResolve payload, its history included, is built, before the
   * first HTTP attempt, and its retries resend that payload, so filtering after it never reaches the bridge.
   * `filterResolvedConversation` logs its own failures and never throws.
   */
  private async fireOnResolveThenFilter(
    command: HandleAgentReplyCommand,
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    channel: ConversationChannel
  ): Promise<void> {
    try {
      await this.fireOnResolveBridgeCall(command, config, conversation, channel);
    } catch (err) {
      this.logger.error(err, `[agent:${command.agentIdentifier}] Failed to fire onResolve bridge call`);
    }

    await this.conversationService.filterResolvedConversation({
      conversationId: conversation._id,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });
  }

  private async reactOnResolve(
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    channel: ConversationChannel
  ): Promise<void> {
    const firstMessageId = channel.firstPlatformMessageId;
    if (!firstMessageId || !config.reactionOnResolved) return;

    await this.outboundGateway.reactToMessage(
      conversation._agentId,
      config.integrationIdentifier,
      channel.platformThreadId,
      firstMessageId,
      config.reactionOnResolved,
      channel.workspace?.id
    );
  }

  private async fireOnResolveBridgeCall(
    command: HandleAgentReplyCommand,
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    channel: ConversationChannel
  ): Promise<void> {
    const subscriberParticipant = conversation.participants.find(
      (p) => p.type === ConversationParticipantTypeEnum.SUBSCRIBER
    );
    const subscriber = subscriberParticipant
      ? await this.subscriberRepository.findBySubscriberId(command.environmentId, subscriberParticipant.id)
      : null;

    await this.bridgeExecutor.execute({
      event: AgentEventEnum.ON_RESOLVE,
      config,
      conversation,
      subscriber,
      message: null,
      platformContext: buildAgentPlatformContext({
        platformThreadId: channel.platformThreadId,
        channelId: '',
        isDM: false,
        message: null,
        email: buildEmailPlatformContext({
          platform: config.platform,
          message: null,
          firstPlatformMessageId: channel.firstPlatformMessageId,
        }),
      }),
    });
  }
}
