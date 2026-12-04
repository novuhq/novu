import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import {
  AgentIntegrationEntity,
  AgentIntegrationRepository,
  AgentRepository,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { AuditActionEnum, validateAgentPlatformEventsForward } from '@novu/shared';
import { isKeylessOrganization } from '../../../../keyless/keyless-organization.helpers';
import {
  PlatformEventsAccess,
  platformEventsIneligibleReason,
} from '../../../conversation-runtime/platform-events/platform-events-access.service';
import type { AgentIntegrationResponseDto } from '../../../shared/dtos';
import { toAgentIntegrationResponse } from '../../../shared/mappers/agent-response.mapper';
import { agentIntegrationResource } from '../../../shared/util/agent-audit';
import { resolveAgentPlatform } from '../../../shared/util/provider-to-platform';
import { UpdateAgentIntegrationCommand } from './update-agent-integration.command';

type LinkedIntegration = Pick<
  IntegrationEntity,
  '_id' | 'identifier' | 'name' | 'providerId' | 'channel' | 'active' | 'credentials'
>;

type AgentForUpdate = { _id: string; identifier: string; name: string; runtime?: string; managedRuntime?: unknown };

const INTEGRATION_PROJECTION = '_id identifier name providerId channel active credentials';

@Injectable()
export class UpdateAgentIntegration {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly auditLogService: AuditLogService,
    private readonly platformEventsAccess: PlatformEventsAccess
  ) {}

  async execute(command: UpdateAgentIntegrationCommand): Promise<AgentIntegrationResponseDto> {
    if (command.integrationIdentifier === undefined && command.platformEventsForward === undefined) {
      throw new BadRequestException('Provide `integrationIdentifier`, `platformEvents`, or both.');
    }

    const agent = (await this.agentRepository.findOne(
      {
        identifier: command.agentIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_id', 'identifier', 'name', 'runtime', 'managedRuntime']
    )) as AgentForUpdate | null;

    if (!agent) {
      throw new NotFoundException(`Agent with identifier "${command.agentIdentifier}" was not found.`);
    }

    let link = await this.findLink(command, agent._id);

    if (!link) {
      throw new NotFoundException(
        `Agent-integration link "${command.agentIntegrationId}" was not found for this agent.`
      );
    }

    // Everything is resolved and validated before the first write, so a rejected request changes nothing.
    const integration =
      command.integrationIdentifier !== undefined
        ? await this.findTargetIntegration(command)
        : await this.findCurrentIntegration(command, link);
    const forward =
      command.platformEventsForward !== undefined
        ? await this.validatePlatformEvents(command, agent, integration, command.platformEventsForward)
        : undefined;

    if (command.integrationIdentifier !== undefined) {
      link = await this.repoint(command, agent, link, integration);
    }

    if (forward !== undefined) {
      link = await this.setPlatformEvents(command, agent, link, integration, forward);
    }

    return toAgentIntegrationResponse(link, integration, agent);
  }

  private async findTargetIntegration(command: UpdateAgentIntegrationCommand): Promise<LinkedIntegration> {
    const target = await this.integrationRepository.findOne(
      {
        identifier: command.integrationIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      INTEGRATION_PROJECTION
    );

    if (!target) {
      throw new NotFoundException(`Integration with identifier "${command.integrationIdentifier}" was not found.`);
    }

    return target;
  }

  private async findCurrentIntegration(
    command: UpdateAgentIntegrationCommand,
    link: AgentIntegrationEntity
  ): Promise<LinkedIntegration> {
    const current = await this.integrationRepository.findOne(
      {
        _id: link._integrationId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      INTEGRATION_PROJECTION
    );

    if (!current) {
      throw new NotFoundException(`The integration linked by "${command.agentIntegrationId}" was not found.`);
    }

    return current;
  }

  /** The normalized allowlist, or throws when it cannot be saved for this integration. Writes nothing. */
  private async validatePlatformEvents(
    command: UpdateAgentIntegrationCommand,
    agent: AgentForUpdate,
    integration: LinkedIntegration,
    forward: string[]
  ): Promise<string[]> {
    const normalized = [...new Set(forward.map((type) => type.trim()))];

    // Clearing the list is always allowed, so a customer can turn forwarding off after the flag or eligibility changes.
    if (normalized.length === 0) {
      return normalized;
    }

    const platform = resolveAgentPlatform(integration.providerId) ?? integration.providerId;
    const enabled = await this.platformEventsAccess.isEnabled(command.organizationId, command.environmentId);
    if (!enabled) {
      throw new ForbiddenException('Platform events are not enabled for this organization.');
    }

    const ineligible = platformEventsIneligibleReason({
      platform,
      isKeyless: isKeylessOrganization(command.organizationId),
      isHumanRelay: agent.runtime === 'human_relay',
      isManaged: agent.runtime === 'managed' && !!agent.managedRuntime,
    });
    if (ineligible) {
      throw new UnprocessableEntityException(ineligible);
    }

    const problems = validateAgentPlatformEventsForward(platform, normalized);
    if (problems.length > 0) {
      throw new BadRequestException(problems.join(' '));
    }

    return normalized;
  }

  private async findLink(command: UpdateAgentIntegrationCommand, agentId: string) {
    return this.agentIntegrationRepository.findOne(
      {
        _id: command.agentIntegrationId,
        _agentId: agentId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      '*'
    );
  }

  private async setPlatformEvents(
    command: UpdateAgentIntegrationCommand,
    agent: AgentForUpdate,
    link: AgentIntegrationEntity,
    integration: LinkedIntegration,
    forward: string[]
  ): Promise<AgentIntegrationEntity> {
    const before = link.platformEvents?.forward ?? [];

    await this.agentIntegrationRepository.updateOne(
      {
        _id: link._id,
        _agentId: agent._id,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      forward.length > 0 ? { $set: { platformEvents: { forward: forward } } } : { $unset: { platformEvents: '' } }
    );

    const updated = await this.findLink(command, agent._id);
    if (!updated) {
      throw new NotFoundException(`Agent-integration link "${command.agentIntegrationId}" was not found after update.`);
    }

    await this.auditLogService.record(command.organizationId, async () => ({
      action: AuditActionEnum.AGENT_INTEGRATION_UPDATED,
      environmentId: command.environmentId,
      resource: agentIntegrationResource(updated, integration),
      before: { platformEvents: before },
      after: { platformEvents: forward },
      details: { agent: agent.name || agent.identifier },
    }));

    return updated;
  }

  private async repoint(
    command: UpdateAgentIntegrationCommand,
    agent: AgentForUpdate,
    existingLink: AgentIntegrationEntity,
    targetIntegration: LinkedIntegration
  ): Promise<AgentIntegrationEntity> {
    if (existingLink._integrationId === targetIntegration._id) {
      return existingLink;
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

    const updated = await this.findLink(command, agent._id);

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

    return updated;
  }
}
