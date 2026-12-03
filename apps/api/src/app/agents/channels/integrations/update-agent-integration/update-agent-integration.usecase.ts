import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { AgentIntegrationRepository, AgentRepository, IntegrationRepository } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import type { AgentIntegrationResponseDto } from '../../../shared/dtos';
import { toAgentIntegrationResponse } from '../../../shared/mappers/agent-response.mapper';
import { agentIntegrationResource } from '../../../shared/util/agent-audit';
import { UpdateAgentIntegrationCommand } from './update-agent-integration.command';

@Injectable()
export class UpdateAgentIntegration {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateAgentIntegrationCommand): Promise<AgentIntegrationResponseDto> {
    const agent = await this.agentRepository.findOne(
      {
        identifier: command.agentIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_id', 'identifier', 'name']
    );

    if (!agent) {
      throw new NotFoundException(`Agent with identifier "${command.agentIdentifier}" was not found.`);
    }

    const existingLink = await this.agentIntegrationRepository.findOne(
      {
        _id: command.agentIntegrationId,
        _agentId: agent._id,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      '*'
    );

    if (!existingLink) {
      throw new NotFoundException(
        `Agent-integration link "${command.agentIntegrationId}" was not found for this agent.`
      );
    }

    const targetIntegration = await this.integrationRepository.findOne(
      {
        identifier: command.integrationIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      '_id identifier name providerId channel active credentials'
    );

    if (!targetIntegration) {
      throw new NotFoundException(`Integration with identifier "${command.integrationIdentifier}" was not found.`);
    }

    if (existingLink._integrationId === targetIntegration._id) {
      return toAgentIntegrationResponse(existingLink, targetIntegration, agent);
    }

    const duplicate = await this.agentIntegrationRepository.findOne(
      {
        _agentId: agent._id,
        _integrationId: targetIntegration._id,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_id']
    );

    if (duplicate && duplicate._id !== command.agentIntegrationId) {
      throw new ConflictException('This integration is already linked to the agent.');
    }

    // The duplicate check above only sees active links; a tombstoned (disconnected)
    // link for the target integration would still trip the unique
    // (_agentId, _integrationId) index when the update re-points this link.
    await this.agentIntegrationRepository.delete({
      _agentId: agent._id,
      _integrationId: targetIntegration._id,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      disconnectedAt: { $ne: null },
    });

    await this.agentIntegrationRepository.updateOne(
      {
        _id: command.agentIntegrationId,
        _agentId: agent._id,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      { $set: { _integrationId: targetIntegration._id } }
    );

    const updated = await this.agentIntegrationRepository.findById(
      {
        _id: command.agentIntegrationId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      '*'
    );

    if (!updated) {
      throw new NotFoundException(`Agent-integration link "${command.agentIntegrationId}" was not found after update.`);
    }

    await this.auditLogService.record(command.organizationId, async () => {
      const previousIntegration = await this.integrationRepository.findOne(
        {
          _id: existingLink._integrationId,
          _environmentId: command.environmentId,
          _organizationId: command.organizationId,
        },
        '_id identifier name'
      );

      return {
        action: AuditActionEnum.AGENT_INTEGRATION_UPDATED,
        environmentId: command.environmentId,
        resource: agentIntegrationResource(updated, targetIntegration),
        before: { integration: previousIntegration?.identifier ?? existingLink._integrationId },
        after: { integration: targetIntegration.identifier },
        details: { agent: agent.name || agent.identifier },
      };
    });

    return toAgentIntegrationResponse(updated, targetIntegration, agent);
  }
}
