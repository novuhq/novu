import { Injectable } from '@nestjs/common';
import { DEMO_QUOTA_EXHAUSTED_REPLY, DemoQuotaExhaustedError, PinoLogger } from '@novu/application-generic';
import { InboundAckService } from '../conversation-runtime/ack/inbound-ack.service';
import { AgentConversationService } from '../conversation-runtime/conversation/agent-conversation.service';
import { OutboundGateway } from '../conversation-runtime/egress/outbound.gateway';
import type { AgentRuntime } from '../conversation-runtime/runtime/agent-runtime.port';
import type { ConversationTurn } from '../conversation-runtime/runtime/conversation-turn';
import { applyPlatformThreadIdToThread } from '../conversation-runtime/runtime/platform-thread.util';
import { AgentEventEnum } from '../shared/enums/agent-event.enum';
import { AgentPlatformEnum } from '../shared/enums/agent-platform.enum';
import { parseToolApprovalActionId } from '../shared/tool-approval/action-id';
import { ManagedAgentService } from './managed-agent.service';
import {
  isLinkedAgentNotFoundError,
  isMissingReadToolForSkillsError,
  LINKED_AGENT_NOT_FOUND_REPLY,
  MISSING_READ_TOOL_FOR_SKILLS_REPLY,
} from './managed-agent-errors';
import { ConfirmToolApprovalCommand } from './tool-approval/confirm-tool-approval.command';
import { ConfirmToolApproval } from './tool-approval/confirm-tool-approval.usecase';

@Injectable()
export class ManagedRuntime implements AgentRuntime {
  constructor(
    private readonly managedAgentService: ManagedAgentService,
    private readonly confirmToolApproval: ConfirmToolApproval,
    private readonly outboundGateway: OutboundGateway,
    private readonly conversationService: AgentConversationService,
    private readonly inboundAck: InboundAckService,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async dispatch(turn: ConversationTurn): Promise<void> {
    if (turn.event === AgentEventEnum.ON_ACTION) {
      await this.handleAction(turn);

      return;
    }

    // Managed agents act on new and edited inbound messages. Other lifecycle
    // events (reactions, deletes) stay bridge-only today.
    if (turn.event !== AgentEventEnum.ON_MESSAGE && turn.event !== AgentEventEnum.ON_MESSAGE_UPDATED) {
      return;
    }

    // Subscriber-access denial / open leftovers are owned by the inbound handler gate.
    // Keyless email demos may reach here without a subscriber (handler bypass).
    const isKeylessEmailDemo = turn.config.isKeyless && turn.config.platform === AgentPlatformEnum.EMAIL;
    if (!turn.subscriber && !isKeylessEmailDemo) {
      this.logger.warn(
        {
          agentId: turn.agentId,
          conversationId: turn.conversation._id,
          platform: turn.config.platform,
        },
        'Managed dispatch reached without subscriber after handler gate — skipping'
      );

      return;
    }

    try {
      const { status } = await this.managedAgentService.dispatch(
        {
          config: turn.config,
          conversation: turn.conversation,
          subscriber: turn.subscriber,
          userMessageText: turn.message?.text ?? '',
          senderName: turn.message?.author.fullName,
          storedAttachments: turn.storedAttachments,
          receivedAttachmentCount: turn.message?.attachments?.length,
          workflowOrigin: turn.workflowOrigin,
          unseenThreadMessages: turn.unseenThreadMessages,
          platformThreadId: turn.platformThreadId,
          platformMessageId: turn.message?.id,
          platformUserId: turn.platformUserId,
        },
        turn.agent
      );

      const ackParams = {
        agentId: turn.agentId,
        config: turn.config,
        platformThreadId: turn.platformThreadId,
        platformMessageId: turn.message?.id,
      };

      if (status === 'active') {
        const channel = this.conversationService.getPrimaryChannel(turn.conversation);
        const isFirstMessage = !!turn.message?.id && channel.firstPlatformMessageId === turn.message.id;

        await this.inboundAck.showWorkingSignal({
          ...ackParams,
          isFirstMessage,
        });
      } else if (status === 'queued') {
        await this.inboundAck.showQueuedSignal(ackParams);
      }
    } catch (err) {
      const reply = this.getDispatchErrorReply(turn, err);
      if (!reply) {
        throw err;
      }

      await this.replyOnThread(turn, reply);
    }
  }

  /**
   * Copy for dispatch failures the user can act on. Sync createSession / events.send
   * failures never reach the async session.error webhook path, so without a reply
   * here the ChatInstanceRegistry logs+swallows the error and the user gets nothing.
   * Returns undefined for anything else, which the caller re-throws.
   */
  private getDispatchErrorReply(turn: ConversationTurn, err: unknown): string | undefined {
    if (err instanceof DemoQuotaExhaustedError) {
      return DEMO_QUOTA_EXHAUSTED_REPLY;
    }

    const logContext = {
      agentId: turn.agentId,
      conversationId: turn.conversation._id,
      err: err instanceof Error ? err.message : err,
    };

    if (isMissingReadToolForSkillsError(err)) {
      this.logger.warn(logContext, 'Managed dispatch rejected: skills require the read tool');

      return MISSING_READ_TOOL_FOR_SKILLS_REPLY;
    }

    // The stored externalAgentId is gone from the integration's Anthropic workspace
    // (deleted in Claude Console, or the API key now points at another workspace).
    // A customer configuration problem, not a Novu bug: reply instead of re-throwing to Sentry.
    if (isLinkedAgentNotFoundError(err)) {
      this.logger.warn(
        logContext,
        'Managed dispatch rejected: linked Claude agent not found in the Anthropic workspace'
      );

      return LINKED_AGENT_NOT_FOUND_REPLY;
    }

    return undefined;
  }

  /**
   * Card clicks on a managed agent are Novu-internal only: MCP Approve/Deny
   * (mcp-approval:*) is confirmed here; any other id is a no-op (managed agents
   * have no bridge onAction to forward to, and link buttons are handled in ingress).
   */
  private async handleAction(turn: ConversationTurn): Promise<void> {
    const parsed = parseToolApprovalActionId(turn.action?.id);
    if (!parsed) {
      return;
    }

    await this.confirmToolApproval.execute(
      ConfirmToolApprovalCommand.create({
        userId: turn.config.organizationId,
        environmentId: turn.config.environmentId,
        organizationId: turn.config.organizationId,
        conversationId: turn.conversation._id,
        agentIdentifier: turn.config.agentIdentifier,
        integrationIdentifier: turn.config.integrationIdentifier,
        agentId: turn.agentId,
        subscriberId: turn.subscriber?.subscriberId ?? undefined,
        platform: turn.config.platform,
        parsed,
        sourceMessageId: turn.action?.sourceMessageId,
        platformThreadId: turn.platformThreadId,
        platformUserId: turn.platformUserId,
        actionValue: turn.action?.value,
      })
    );
  }

  private async replyOnThread(turn: ConversationTurn, markdown: string): Promise<void> {
    applyPlatformThreadIdToThread(turn.thread, turn.platformThreadId);
    await this.outboundGateway.replyOnThread(
      turn.thread,
      { markdown },
      {
        persist: {
          conversationId: turn.conversation._id,
          channel: this.conversationService.getPrimaryChannel(turn.conversation),
          agentIdentifier: turn.config.agentIdentifier,
          content: markdown,
          environmentId: turn.config.environmentId,
          organizationId: turn.config.organizationId,
        },
      }
    );
  }
}
