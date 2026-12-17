import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AgentEntity,
  AgentIntegrationRepository,
  AgentRepository,
  IntegrationRepository,
  LinkedIntegration,
} from '@novu/dal';
import { ChatProviderIdEnum } from '@novu/shared';

import { AgentChannelSyncPlanner } from './agent-channel-sync-planner';
import { SyncAgentToEnvironmentCommand } from './sync-agent-to-environment.command';

type TargetIntegration = { channel: LinkedIntegration; existingId: string | null };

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
    // Every conflict surfaces before the first write, so a refused publish leaves the target as it was.
    const targetIntegrations = await Promise.all(
      plan.link.map((channel) =>
        this.resolveTargetIntegration(channel, existingTargetAgent?._id ?? null, targetEnvironmentId, organizationId)
      )
    );

    const targetAgent = await this.upsertTargetAgent(
      sourceAgent,
      existingTargetAgent,
      targetEnvironmentId,
      organizationId
    );
    saved?.();

    for (const targetIntegration of targetIntegrations) {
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

  private async upsertTargetAgent(
    sourceAgent: AgentEntity,
    targetAgent: AgentEntity | null,
    targetEnvironmentId: string,
    organizationId: string
  ): Promise<AgentEntity> {
    if (!targetAgent) {
      return this.agentRepository.create({
        name: sourceAgent.name,
        identifier: sourceAgent.identifier,
        description: sourceAgent.description,
        behavior: sourceAgent.behavior,
        active: false,
        createdBy: sourceAgent.createdBy,
        _environmentId: targetEnvironmentId,
        _organizationId: organizationId,
      });
    }

    await this.agentRepository.update(
      { _id: targetAgent._id, _environmentId: targetEnvironmentId, _organizationId: organizationId },
      { $set: { name: sourceAgent.name, description: sourceAgent.description, behavior: sourceAgent.behavior } }
    );

    return targetAgent;
  }

  private async resolveTargetIntegration(
    channel: LinkedIntegration,
    targetAgentId: string | null,
    targetEnvironmentId: string,
    organizationId: string
  ): Promise<TargetIntegration> {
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

    if (match && match.providerId === ChatProviderIdEnum.Telegram) {
      await this.assertNotLinkedToAnotherAgent(
        match._id,
        channel.identifier,
        targetAgentId,
        targetEnvironmentId,
        organizationId
      );
    }

    return { channel, existingId: match?._id ?? null };
  }

  /** A Telegram bot delivers each chat to one agent, the same rule adding the channel in the dashboard enforces. */
  private async assertNotLinkedToAnotherAgent(
    integrationId: string,
    identifier: string,
    targetAgentId: string | null,
    targetEnvironmentId: string,
    organizationId: string
  ): Promise<void> {
    const linkedElsewhere = await this.agentIntegrationRepository.findOne(
      { _integrationId: integrationId, _environmentId: targetEnvironmentId, _organizationId: organizationId },
      ['_agentId']
    );

    if (linkedElsewhere && linkedElsewhere._agentId !== targetAgentId) {
      throw new ConflictException(
        `The integration "${identifier}" is already linked to a different agent in the target environment.`
      );
    }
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
