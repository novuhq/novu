import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AgentEntity,
  AgentIntegrationRepository,
  AgentRepository,
  IntegrationRepository,
  LinkedIntegration,
} from '@novu/dal';
import { AgentSubscriberAccessEnum, ChatProviderIdEnum } from '@novu/shared';

import { AgentChannelSyncPlanner } from './agent-channel-sync-planner';
import { SyncAgentToEnvironmentCommand } from './sync-agent-to-environment.command';

type OwnerLink = { linkId: string; agentId: string };
type TargetIntegration = { channel: LinkedIntegration; existingId: string | null; handOverFrom: OwnerLink | null };

@Injectable()
export class SyncAgentToEnvironment {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly channelSyncPlanner: AgentChannelSyncPlanner
  ) {}

  /**
   * Copies the agent and its integration links into the target environment, and returns the agent's id there. `saved`
   * hears once the agent itself is saved there, before its integration links, which can still fail after.
   */
  async execute(command: SyncAgentToEnvironmentCommand, saved?: () => void): Promise<string> {
    const { agentIdentifier, environmentId: sourceEnvironmentId, targetEnvironmentId, organizationId } = command;

    if (sourceEnvironmentId === targetEnvironmentId) {
      throw new Error('Source and target environments cannot be the same');
    }

    const sourceAgent = await this.agentRepository.findOne(
      { identifier: agentIdentifier, _environmentId: sourceEnvironmentId, _organizationId: organizationId },
      '*'
    );

    if (!sourceAgent) {
      throw new NotFoundException(`Source agent "${agentIdentifier}" not found in environment ${sourceEnvironmentId}`);
    }

    const existingTargetAgent = await this.agentRepository.findOne(
      { identifier: agentIdentifier, _environmentId: targetEnvironmentId, _organizationId: organizationId },
      '*'
    );
    const [sourceChannels, targetChannels] = await Promise.all([
      this.agentIntegrationRepository.listLinkedIntegrations({
        organizationId,
        environmentId: sourceEnvironmentId,
        agentIds: [sourceAgent._id],
      }),
      this.agentIntegrationRepository.listLinkedIntegrations({
        organizationId,
        environmentId: targetEnvironmentId,
        agentIds: existingTargetAgent ? [existingTargetAgent._id] : [],
      }),
    ]);
    const plan = await this.channelSyncPlanner.plan({
      sourceChannels,
      targetChannels,
      sourceEnvironmentId,
      organizationId,
    });
    // Every source channel is checked before the first write, linked or not, so a refused publish leaves the target as
    // it was and a provider change on an already linked identifier is refused too.
    const resolved = await Promise.all(
      sourceChannels.map((channel) =>
        this.resolveTargetIntegration(channel, existingTargetAgent?._id ?? null, {
          sourceEnvironmentId,
          targetEnvironmentId,
          organizationId,
        })
      )
    );
    const toLink = new Set(plan.link);
    const targetIntegrations = resolved.filter((target) => toLink.has(target.channel));

    const targetAgent = await this.upsertTargetAgent(
      sourceAgent,
      existingTargetAgent,
      targetEnvironmentId,
      organizationId
    );
    saved?.();

    for (const targetIntegration of targetIntegrations) {
      if (targetIntegration.handOverFrom) {
        await this.agentIntegrationRepository.softDisconnect({
          agentIntegrationId: targetIntegration.handOverFrom.linkId,
          agentId: targetIntegration.handOverFrom.agentId,
          environmentId: targetEnvironmentId,
          organizationId,
        });
      }

      const integrationId =
        targetIntegration.existingId ??
        (await this.createEmptyIntegration(targetIntegration.channel, targetEnvironmentId, organizationId));

      await this.agentIntegrationRepository.createOrReviveLink({
        agentId: targetAgent._id,
        integrationId,
        environmentId: targetEnvironmentId,
        organizationId,
      });
    }

    for (const channel of plan.unlink) {
      await this.agentIntegrationRepository.softDisconnect({
        agentIntegrationId: channel.linkId,
        agentId: targetAgent._id,
        environmentId: targetEnvironmentId,
        organizationId,
      });
    }

    return targetAgent._id;
  }

  private behaviorForTargetEnvironment(sourceAgent: AgentEntity): AgentEntity['behavior'] {
    const behavior = sourceAgent.behavior;

    if (behavior?.subscriberAccess) {
      return behavior;
    }

    const isManaged =
      sourceAgent.runtime === 'managed' && sourceAgent.managedRuntime != null && sourceAgent.managedRuntime !== undefined;

    return {
      ...behavior,
      subscriberAccess: isManaged ? AgentSubscriberAccessEnum.OPEN : AgentSubscriberAccessEnum.RESTRICTED,
    };
  }

  private async upsertTargetAgent(
    sourceAgent: AgentEntity,
    targetAgent: AgentEntity | null,
    targetEnvironmentId: string,
    organizationId: string
  ): Promise<AgentEntity> {
    const behavior = this.behaviorForTargetEnvironment(sourceAgent);

    if (!targetAgent) {
      return this.agentRepository.create({
        name: sourceAgent.name,
        identifier: sourceAgent.identifier,
        description: sourceAgent.description,
        behavior,
        active: false,
        createdBy: sourceAgent.createdBy,
        _environmentId: targetEnvironmentId,
        _organizationId: organizationId,
      });
    }

    await this.agentRepository.update(
      { _id: targetAgent._id, _environmentId: targetEnvironmentId, _organizationId: organizationId },
      { $set: { name: sourceAgent.name, description: sourceAgent.description, behavior } }
    );

    return targetAgent;
  }

  private async resolveTargetIntegration(
    channel: LinkedIntegration,
    targetAgentId: string | null,
    environments: { sourceEnvironmentId: string; targetEnvironmentId: string; organizationId: string }
  ): Promise<TargetIntegration> {
    const { targetEnvironmentId, organizationId } = environments;
    const existing = await this.integrationRepository.find(
      { identifier: channel.identifier, _environmentId: targetEnvironmentId, _organizationId: organizationId },
      '_id providerId'
    );

    if (existing.length > 1) {
      throw new ConflictException(
        `The target environment has ${existing.length} integrations with the identifier "${channel.identifier}". Keep one and publish again.`
      );
    }

    const [match] = existing;

    if (match && match.providerId !== channel.providerId) {
      throw new ConflictException(
        `The integration "${channel.identifier}" uses ${match.providerId} in the target environment and ${channel.providerId} here. Use the same provider in both environments, or link a different integration.`
      );
    }

    const handOverFrom =
      match && match.providerId === ChatProviderIdEnum.Telegram
        ? await this.findOwnerToHandOverFrom(match._id, channel.identifier, targetAgentId, environments)
        : null;

    return { channel, existingId: match?._id ?? null, handOverFrom };
  }

  /**
   * A Telegram bot delivers each chat to one agent, the rule adding the channel in the dashboard enforces. An owner the
   * source environment still has keeps the bot. An owner the source environment deleted hands it over to this agent,
   * whether or not this publish also removes that owner.
   */
  private async findOwnerToHandOverFrom(
    integrationId: string,
    identifier: string,
    targetAgentId: string | null,
    environments: { sourceEnvironmentId: string; targetEnvironmentId: string; organizationId: string }
  ): Promise<OwnerLink | null> {
    const { sourceEnvironmentId, targetEnvironmentId, organizationId } = environments;
    const owner = await this.agentIntegrationRepository.findOne(
      { _integrationId: integrationId, _environmentId: targetEnvironmentId, _organizationId: organizationId },
      ['_id', '_agentId']
    );

    if (!owner || owner._agentId === targetAgentId) {
      return null;
    }

    const ownerAgent = await this.agentRepository.findOne(
      { _id: owner._agentId, _environmentId: targetEnvironmentId, _organizationId: organizationId },
      ['identifier']
    );
    const ownerStaysInSource =
      ownerAgent &&
      (await this.agentRepository.findOne(
        { identifier: ownerAgent.identifier, _environmentId: sourceEnvironmentId, _organizationId: organizationId },
        ['_id']
      ));

    if (ownerStaysInSource) {
      throw new ConflictException(
        `The integration "${identifier}" is already linked to a different agent in the target environment.`
      );
    }

    return { linkId: owner._id, agentId: owner._agentId };
  }

  private async createEmptyIntegration(
    channel: LinkedIntegration,
    targetEnvironmentId: string,
    organizationId: string
  ): Promise<string> {
    const created = await this.integrationRepository.create({
      providerId: channel.providerId,
      channel: channel.channel,
      kind: channel.kind,
      name: channel.name,
      identifier: channel.identifier,
      credentials: {},
      active: true,
      primary: false,
      priority: 0,
      _environmentId: targetEnvironmentId,
      _organizationId: organizationId,
    });

    return created._id;
  }
}
