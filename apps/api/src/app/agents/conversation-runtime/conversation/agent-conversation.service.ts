import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  FeatureFlagsService,
  getFilterSensitiveFields,
  InMemoryLRUCacheService,
  type ISensitiveFieldFilter,
  PinoLogger,
  SENSITIVE_FIELD_FILTER,
  shortId,
} from '@novu/application-generic';
import {
  ActivityView,
  CommunityOrganizationRepository,
  ConversationActivityEntity,
  ConversationChannel,
  ConversationEntity,
  ConversationParticipantTypeEnum,
  ConversationRepository,
  ConversationStatusEnum,
  EnvironmentRepository,
} from '@novu/dal';
import { getConversationTitle } from './agent-conversation.helpers';
import type {
  ConversationActivityContext,
  DeleteInboundMessageParams,
  FindToolCallParams,
  ImportedInboundMessage,
  ImportInboundMessagesParams,
  PersistAgentActivityParams,
  PersistAgentMessageResult,
  PersistCustomParams,
  PersistHumanInteractionActivityParams,
  PersistInboundMessageParams,
  PersistInboundReactionParams,
  PersistMcpConnectionRequestParams,
  PersistMcpConnectionResultParams,
  PersistToolApprovalDecisionParams,
  PersistToolApprovalRequestParams,
  PersistToolCallParams,
  PersistToolResultParams,
  PersistTriggerSignalParams,
  PersistWorkflowOriginHydrationParams,
  RecordToolResultParams,
  ResolveConversationParams,
  UpdateInboundMessageParams,
  UpdateMetadataParams,
} from './agent-conversation.types';
import { ConversationActivityLedger } from './conversation-activity-ledger';
import type { PersistRunLifecycleParams } from './run-lifecycle-activity';

export {
  AGENT_HISTORY_LIMIT,
  DEFAULT_CONVERSATION_TITLE,
  getConversationTitle,
  getInboundActivityPreview,
  INBOUND_ATTACHMENT_ONLY_PREVIEW,
  normalizeAgentConversationTitle,
} from './agent-conversation.helpers';

export type {
  ConversationActivityContext,
  ImportedInboundMessage,
  ImportInboundMessage,
  ImportInboundMessagesParams,
  MetadataOp,
  PersistAgentActivityParams,
  PersistAgentMessageResult,
  PersistCustomParams,
  PersistHumanInteractionActivityParams,
  PersistInboundMessageParams,
  PersistMcpConnectionRequestParams,
  PersistMcpConnectionResultParams,
  PersistToolApprovalDecisionParams,
  PersistToolApprovalRequestParams,
  PersistToolResultParams,
  PersistTriggerSignalParams,
  PersistWorkflowOriginHydrationParams,
  ResolveConversationParams,
  UpdateMetadataParams,
} from './agent-conversation.types';

export interface CreateOrGetConversationParams {
  environmentId: string;
  organizationId: string;
  agentId: string;
  platform: string;
  integrationId: string;
  platformThreadId: string;
  participantId: string;
  participantType: ConversationParticipantTypeEnum;
  platformUserId: string;
  firstMessageText: string;
  /** Whether the thread is a direct message — persisted for active-conversation window selection. */
  isDirectMessage?: boolean;
  /**
   * Platform workspace/team id (e.g. Slack `team_id`) this thread belongs to. Persisted on the
   * channel so outbound delivery can resolve the correct per-workspace bot token in multi-workspace
   * installs. Absent for single-workspace platforms.
   */
  workspaceId?: string;
  /** Pre-minted durable identifier; for `web_chat`, equals `platformThreadId`. */
  identifier?: string;
  /** Originating Notification id when opening from a workflow-seeded platform thread (create only). */
  notificationId?: string;
  contextKeys?: string[];
}

@Injectable()
export class AgentConversationService {
  constructor(
    private readonly conversationRepository: ConversationRepository,
    private readonly ledger: ConversationActivityLedger,
    private readonly logger: PinoLogger,
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly organizationRepository: CommunityOrganizationRepository,
    private readonly environmentRepository: EnvironmentRepository,
    private readonly inMemoryLRUCacheService: InMemoryLRUCacheService,
    @Inject(SENSITIVE_FIELD_FILTER) private readonly sensitiveFieldFilter: ISensitiveFieldFilter
  ) {
    this.logger.setContext(this.constructor.name);
  }

  // --- Thread ---

  getPrimaryChannel(conversation: ConversationEntity): ConversationChannel {
    const channel = conversation.channels?.[0];
    if (!channel) {
      throw new BadRequestException(`Conversation ${conversation._id} has no channel`);
    }

    return channel;
  }

  async createOrGetConversation(params: CreateOrGetConversationParams): Promise<ConversationEntity> {
    const { environmentId, organizationId, platformThreadId } = params;
    const existing = await this.conversationRepository.findByPlatformThread(
      environmentId,
      organizationId,
      params.agentId,
      params.integrationId,
      platformThreadId
    );
    if (existing) {
      if (params.contextKeys !== undefined) {
        const contextMatch = await this.conversationRepository.findOne(
          {
            _id: existing._id,
            _environmentId: environmentId,
            _organizationId: organizationId,
            $and: [this.conversationRepository.buildContextExactMatchQuery(params.contextKeys)],
          },
          ['_id']
        );
        if (!contextMatch) {
          throw new BadRequestException('Conversation context mismatch');
        }
      } else if (existing.contextKeys?.length) {
        throw new BadRequestException('Conversation context mismatch');
      }

      if (existing.status === ConversationStatusEnum.RESOLVED) {
        await this.conversationRepository.updateStatus(
          environmentId,
          organizationId,
          existing._id,
          ConversationStatusEnum.ACTIVE
        );
        existing.status = ConversationStatusEnum.ACTIVE;

        this.logger.debug(`Reopened resolved conversation ${existing._id} for thread ${platformThreadId}`);
      }

      await this.ensureParticipant(existing, params);

      return existing;
    }

    const conversation = await this.conversationRepository.create({
      identifier: params.identifier ?? `conv_${shortId(12)}`,
      _agentId: params.agentId,
      _notificationId: params.notificationId,
      participants: [
        { type: params.participantType, id: params.participantId },
        { type: ConversationParticipantTypeEnum.AGENT, id: params.agentId },
      ],
      channels: [
        {
          platform: params.platform,
          _integrationId: params.integrationId,
          platformThreadId,
          ...(params.workspaceId ? { workspace: { id: params.workspaceId } } : {}),
        },
      ],
      status: ConversationStatusEnum.ACTIVE,
      title: getConversationTitle(params.firstMessageText),
      metadata: {},
      isDirectMessage: params.isDirectMessage,
      ...(params.contextKeys !== undefined ? { contextKeys: [...params.contextKeys].sort() } : {}),
      _environmentId: environmentId,
      _organizationId: organizationId,
      lastActivityAt: new Date().toISOString(),
    });

    this.logger.debug(`Created conversation ${conversation._id} for thread ${platformThreadId}`);

    return conversation;
  }

  async getConversation(
    conversationId: string,
    environmentId: string,
    organizationId: string
  ): Promise<ConversationEntity | null> {
    return this.conversationRepository.findOne(
      { _id: conversationId, _environmentId: environmentId, _organizationId: organizationId },
      '*'
    );
  }

  async findByPlatformThread(
    environmentId: string,
    organizationId: string,
    agentId: string,
    integrationId: string,
    platformThreadId: string
  ): Promise<ConversationEntity | null> {
    return this.conversationRepository.findByPlatformThread(
      environmentId,
      organizationId,
      agentId,
      integrationId,
      platformThreadId
    );
  }

  async countOtherAgentsOnPlatformThread(
    environmentId: string,
    organizationId: string,
    platformThreadId: string,
    agentId: string
  ): Promise<number> {
    return this.conversationRepository.countOtherAgentsOnPlatformThread(
      environmentId,
      organizationId,
      platformThreadId,
      agentId
    );
  }

  async findByPublicIdentifier(
    environmentId: string,
    organizationId: string,
    identifier: string
  ): Promise<ConversationEntity | null> {
    return this.conversationRepository.findOne(
      {
        _environmentId: environmentId,
        _organizationId: organizationId,
        identifier,
      },
      '*'
    );
  }

  async findByAgentIntegrationParticipant(params: {
    environmentId: string;
    organizationId: string;
    agentId: string;
    integrationId: string;
    participantId: string;
    participantType?: ConversationParticipantTypeEnum;
    title?: string;
    workspaceId?: string;
  }): Promise<ConversationEntity | null> {
    return this.conversationRepository.findByAgentIntegrationParticipant(
      params.environmentId,
      params.organizationId,
      params.agentId,
      params.integrationId,
      params.participantId,
      params.participantType,
      params.title,
      params.workspaceId
    );
  }

  async setFirstPlatformMessageId(
    environmentId: string,
    organizationId: string,
    conversationId: string,
    platformThreadId: string,
    messageId: string
  ): Promise<void> {
    await this.conversationRepository.setFirstPlatformMessageId(
      environmentId,
      organizationId,
      conversationId,
      platformThreadId,
      messageId
    );
  }

  async updateMetadata(params: UpdateMetadataParams): Promise<void> {
    let merged: Record<string, unknown> = { ...(params.currentMetadata ?? {}) };
    const descriptions: string[] = [];

    for (const op of params.ops) {
      switch (op.action) {
        case 'set':
          merged[op.key] = op.value;
          descriptions.push(op.key);
          break;
        case 'delete':
          delete merged[op.key];
          descriptions.push(`-${op.key}`);
          break;
        case 'clear':
          merged = {};
          descriptions.push('(cleared)');
          break;
      }
    }

    const serialized = JSON.stringify(merged);
    if (Buffer.byteLength(serialized) > 65_536) {
      throw new BadRequestException('Conversation metadata exceeds 64KB limit');
    }

    await Promise.all([
      this.conversationRepository.updateMetadata(
        params.environmentId,
        params.organizationId,
        params.conversationId,
        merged
      ),
      this.ledger.persistMetadataSignal({
        ...params,
        content: `Metadata updated: ${descriptions.join(', ')}`,
        payload: merged,
      }),
    ]);
  }

  /**
   * Resolves the conversation, then filters its sensitive tool data. A caller that still delivers the conversation's
   * history, as the agent's onResolve call does, defers the filter and calls `filterResolvedConversation` once it has.
   */
  async resolveConversation(
    params: ResolveConversationParams,
    options: { deferSensitiveFieldFilter?: boolean } = {}
  ): Promise<void> {
    await Promise.all([
      this.conversationRepository.updateStatus(
        params.environmentId,
        params.organizationId,
        params.conversationId,
        ConversationStatusEnum.RESOLVED
      ),
      // Mark for billing so the next agent engagement is counted as a reopen
      // activation (a closed thread ends the active conversation episode).
      this.conversationRepository.markBillingResolved(
        params.environmentId,
        params.organizationId,
        params.conversationId,
        new Date().toISOString()
      ),
      this.conversationRepository.clearExternalSessionId(params.environmentId, params.conversationId),
      this.ledger.persistResolveSignal({
        ...params,
        content: params.summary ?? 'Conversation resolved',
      }),
    ]);

    if (!options.deferSensitiveFieldFilter) {
      await this.filterResolvedConversation(params);
    }
  }

  /**
   * Filters the resolved conversation's tool data and signal payloads with the words Filter uses now, if any. Logs a
   * failure and never throws.
   */
  async filterResolvedConversation({
    conversationId,
    environmentId,
    organizationId,
  }: Pick<ResolveConversationParams, 'conversationId' | 'environmentId' | 'organizationId'>): Promise<void> {
    try {
      const sensitiveFields = await getFilterSensitiveFields(
        {
          featureFlagsService: this.featureFlagsService,
          organizationRepository: this.organizationRepository,
          environmentRepository: this.environmentRepository,
          inMemoryLRUCacheService: this.inMemoryLRUCacheService,
        },
        { organizationId, environmentId }
      );
      if (!sensitiveFields) {
        return;
      }

      await this.sensitiveFieldFilter.filterConversation({
        conversationId,
        environmentId,
        organizationId,
        sensitiveFields,
      });
    } catch (error) {
      this.logger.error(
        { err: error, conversationId, environmentId, organizationId },
        'Failed to filter the sensitive fields of a resolved conversation'
      );
    }
  }

  // --- Messages ---

  async persistInboundMessage(params: PersistInboundMessageParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistInboundMessage(params);
  }

  async countInboundMessagesSince(params: {
    environmentId: string;
    organizationId: string;
    conversationId: string;
    since?: string;
    until?: string;
  }): Promise<number> {
    return this.ledger.countInboundMessagesSince(params);
  }

  async updateInboundMessage(params: UpdateInboundMessageParams): Promise<ConversationActivityEntity | null> {
    return this.ledger.updateInboundMessage(params);
  }

  async deleteInboundMessage(params: DeleteInboundMessageParams): Promise<ConversationActivityEntity | null> {
    return this.ledger.deleteInboundMessage(params);
  }

  async persistInboundReaction(params: PersistInboundReactionParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistInboundReaction(params);
  }

  async importInboundMessages(params: ImportInboundMessagesParams): Promise<ImportedInboundMessage[]> {
    return this.ledger.importInboundMessages(params);
  }

  async persistAgentMessage(params: PersistAgentActivityParams): Promise<PersistAgentMessageResult> {
    return this.ledger.persistAgentMessage(params);
  }

  async setAgentMessagePlatformMessageId(params: {
    environmentId: string;
    organizationId: string;
    conversationId: string;
    activityId: string;
    platformMessageId: string;
  }): Promise<void> {
    return this.ledger.setAgentMessagePlatformMessageId(params);
  }

  async deleteAgentMessage(params: {
    environmentId: string;
    organizationId: string;
    conversationId: string;
    activityId: string;
  }): Promise<void> {
    return this.ledger.deleteAgentMessage(params);
  }

  async persistAgentEdit(params: PersistAgentActivityParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistAgentEdit(params);
  }

  async persistAgentDelete(params: PersistAgentActivityParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistAgentDelete(params);
  }

  async persistWorkflowOriginHydration(params: PersistWorkflowOriginHydrationParams): Promise<void> {
    return this.ledger.persistWorkflowOriginHydration(params);
  }

  async isWorkflowOriginHydrated(
    environmentId: string,
    conversationId: string,
    platformMessageId: string
  ): Promise<boolean> {
    return this.ledger.isWorkflowOriginHydrated(environmentId, conversationId, platformMessageId);
  }

  async setNotificationId(
    environmentId: string,
    organizationId: string,
    conversationId: string,
    notificationId: string
  ): Promise<void> {
    await this.conversationRepository.setNotificationId(environmentId, organizationId, conversationId, notificationId);
  }

  async listForView(params: {
    view: ActivityView;
    environmentId: string;
    organizationId: string;
    conversationId: string;
    limit?: number;
    before?: string;
  }): Promise<{ data: ConversationActivityEntity[]; hasMore: boolean }> {
    return this.ledger.listForView(params);
  }

  // --- Tools ---

  async persistToolApprovalRequest(params: PersistToolApprovalRequestParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistToolApprovalRequest(params);
  }

  async linkToolApprovalRequestCard(params: {
    environmentId: string;
    organizationId: string;
    conversationId: string;
    activityId: string;
    platformMessageId: string;
  }): Promise<void> {
    return this.ledger.linkToolApprovalRequestCard(params);
  }

  async persistToolApprovalDecision(params: PersistToolApprovalDecisionParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistToolApprovalDecision(params);
  }

  async persistHumanInteractionRequest(
    params: PersistHumanInteractionActivityParams
  ): Promise<ConversationActivityEntity> {
    return this.ledger.persistHumanInteractionRequest(params);
  }

  async persistHumanInteractionResponse(
    params: PersistHumanInteractionActivityParams
  ): Promise<ConversationActivityEntity> {
    return this.ledger.persistHumanInteractionResponse(params);
  }

  async persistToolCall(params: PersistToolCallParams): Promise<void> {
    return this.ledger.persistToolCall(params);
  }

  async findToolCallName(params: FindToolCallParams): Promise<string | undefined> {
    return this.ledger.findToolCallName(params);
  }

  async recordToolResult(params: RecordToolResultParams): Promise<void> {
    return this.ledger.recordToolResult(params);
  }

  async persistToolResult(params: PersistToolResultParams): Promise<void> {
    return this.ledger.persistToolResult(params);
  }

  async persistMcpConnectionRequest(params: PersistMcpConnectionRequestParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistMcpConnectionRequest(params);
  }

  async persistMcpConnectionResult(params: PersistMcpConnectionResultParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistMcpConnectionResult(params);
  }

  async persistCustom(params: PersistCustomParams): Promise<ConversationActivityEntity> {
    return this.ledger.persistCustom(params);
  }

  async persistTriggerSignal(params: PersistTriggerSignalParams): Promise<void> {
    return this.ledger.persistTriggerSignal(params);
  }

  async persistRunLifecycle(params: PersistRunLifecycleParams): Promise<ConversationActivityEntity | null> {
    return this.ledger.persistRunLifecycle(params);
  }

  async findOpenRunId(params: {
    environmentId: string;
    organizationId: string;
    conversationId: string;
    turnMessageId?: string;
  }): Promise<string | undefined> {
    return this.ledger.findOpenRunId(params);
  }

  // --- Lookups ---

  async findByPlatformMessageId(
    environmentId: string,
    conversationId: string,
    platformMessageId: string
  ): Promise<ConversationActivityEntity | null> {
    return this.ledger.findByPlatformMessageId(environmentId, conversationId, platformMessageId);
  }

  async resolveCurrentMessage(
    environmentId: string,
    conversationId: string,
    platformMessageId: string
  ): Promise<ConversationActivityEntity | null> {
    return this.ledger.resolveCurrentMessage(environmentId, conversationId, platformMessageId);
  }

  async findSourceActivity(
    environmentId: string,
    conversationId: string,
    platformMessageId: string
  ): Promise<ConversationActivityEntity | null> {
    return this.findByPlatformMessageId(environmentId, conversationId, platformMessageId);
  }

  async countAgentMessages(environmentId: string, conversationId: string): Promise<number> {
    return this.ledger.countAgentMessages(environmentId, conversationId);
  }

  async findAgentMessageByIdentifier(
    environmentId: string,
    conversationId: string,
    identifier: string
  ): Promise<ConversationActivityEntity | null> {
    return this.ledger.findAgentMessageByIdentifier(environmentId, conversationId, identifier);
  }

  async findActivityByIdentifier(
    environmentId: string,
    identifier: string
  ): Promise<Pick<ConversationActivityEntity, '_id' | 'platformThreadId'> | null> {
    return this.ledger.findActivityByIdentifier(environmentId, identifier);
  }

  async findToolActivitiesByPlanMessageId(
    environmentId: string,
    conversationId: string,
    planMessageId: string
  ): Promise<ConversationActivityEntity[]> {
    return this.ledger.findToolActivitiesByPlanMessageId(environmentId, conversationId, planMessageId);
  }

  async persistToolUseSignal(
    params: ConversationActivityContext & { content: string; payload: Record<string, unknown> }
  ): Promise<void> {
    return this.ledger.persistToolUseSignal(params);
  }

  async persistInboundActionAccept(
    params: ConversationActivityContext & { identifier: string; actionId: string }
  ): Promise<void> {
    return this.ledger.persistInboundActionAccept(params);
  }

  async enrichToolUseSignal(params: {
    environmentId: string;
    organizationId: string;
    conversationId: string;
    activityId: string;
    content: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    return this.ledger.enrichToolUseSignal(params);
  }

  async repointSubscriberSender(params: {
    environmentId: string;
    organizationId: string;
    fromSubscriberId: string;
    toSubscriberId: string;
  }): Promise<number> {
    return this.ledger.repointSubscriberSender(params);
  }

  // --- Sequence ---

  async mintEventSequence(params: {
    environmentId: string;
    organizationId: string;
    conversationId: string;
  }): Promise<number> {
    return this.ledger.mint(params);
  }

  /** Saves a changed title with its live event's sequence as `eventSequence`; `null` when the title is unchanged. */
  async updateTitleAndMintEventSequence(
    params: { environmentId: string; organizationId: string; conversationId: string },
    title: string
  ): Promise<ConversationEntity | null> {
    return this.ledger.updateTitleAndMint(params, title);
  }

  private async ensureParticipant(conversation: ConversationEntity, params: CreateOrGetConversationParams) {
    const alreadyPresent = conversation.participants.some(
      (p) => p.id === params.participantId && p.type === params.participantType
    );
    if (alreadyPresent) return;

    const platformIdentity = `${params.platform}:${params.platformUserId}`;

    if (params.participantType === ConversationParticipantTypeEnum.SUBSCRIBER) {
      const platformUserIdx = conversation.participants.findIndex(
        (p) => p.type === ConversationParticipantTypeEnum.PLATFORM_USER && p.id === platformIdentity
      );

      if (platformUserIdx !== -1) {
        conversation.participants[platformUserIdx] = { type: params.participantType, id: params.participantId };

        this.logger.debug(
          `Upgraded participant ${platformIdentity} → subscriber ${params.participantId} in conversation ${conversation._id}`
        );
      } else {
        conversation.participants.push({ type: params.participantType, id: params.participantId });
      }
    } else {
      conversation.participants.push({ type: params.participantType, id: params.participantId });
    }

    await this.conversationRepository.updateParticipants(
      params.environmentId,
      params.organizationId,
      conversation._id,
      conversation.participants
    );
  }
}
