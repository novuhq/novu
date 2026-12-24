import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogService,
  InstrumentUsecase,
  isAgentSharedInboxEnabled,
  pickAgentInboxIntegration,
} from '@novu/application-generic';
import { AgentIntegrationRepository, AgentRepository, DomainRouteRepository, IntegrationRepository } from '@novu/dal';
import { AGENT_INBOX_PROVIDER_IDS, AuditActionEnum, ChannelTypeEnum, DomainRouteTypeEnum } from '@novu/shared';

import { integrationResource } from '../../../../integrations/utils/integration-audit';

import type { AgentIntegrationResponseDto } from '../../../shared/dtos';
import { toAgentIntegrationResponse } from '../../../shared/mappers/agent-response.mapper';
import { UpdateAgentInboxSharedCommand } from './update-agent-inbox-shared.command';

/**
 * Toggle the Novu shared inbox on/off for a single agent. Disabling is the
 * "replaceShared" semantic the dashboard reaches for once a custom-domain
 * inbox is configured — the worker then drops mail addressed to this agent on
 * `agentconnect.sh`. We refuse to disable when no custom address is configured
 * (would leave the agent with zero inbound paths).
 */
@Injectable()
export class UpdateAgentInboxShared {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly domainRouteRepository: DomainRouteRepository,
    private readonly auditLogService: AuditLogService
  ) {}

  @InstrumentUsecase()
  async execute(command: UpdateAgentInboxSharedCommand): Promise<AgentIntegrationResponseDto> {
    const agent = await this.agentRepository.findOne(
      {
        identifier: command.agentIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      '*'
    );
    if (!agent) {
      throw new NotFoundException(`Agent "${command.agentIdentifier}" not found.`);
    }

    const { integration, link } = await this.loadNovuAgentIntegration(
      agent._id,
      command.environmentId,
      command.organizationId
    );

    if (command.disabled && !isAgentSharedInboxEnabled()) {
      throw new BadRequestException('Shared inbox feature is not enabled on this deployment.');
    }

    if (command.disabled) {
      const customCount = await this.domainRouteRepository.count({
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        type: DomainRouteTypeEnum.AGENT,
        destination: agent._id,
      });
      if (customCount === 0) {
        throw new BadRequestException(
          'Cannot disable the shared inbox: add at least one custom-domain inbox first so the agent still receives mail.'
        );
      }
    }

    await this.integrationRepository.update(
      {
        _id: integration._id,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      { $set: { 'credentials.sharedInboxDisabled': command.disabled } }
    );

    const refreshed = await this.integrationRepository.findOne({
      _id: integration._id,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
    });

    if (!refreshed) {
      throw new NotFoundException('No Novu Email integration found for this agent.');
    }

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.INTEGRATION_UPDATED,
      environmentId: command.environmentId,
      resource: integrationResource(refreshed),
      before: { credentials: { sharedInboxDisabled: integration.credentials?.sharedInboxDisabled } },
      after: { credentials: { sharedInboxDisabled: refreshed.credentials?.sharedInboxDisabled } },
    }));

    return toAgentIntegrationResponse(link, refreshed, {
      _id: agent._id,
      identifier: agent.identifier,
      name: agent.name,
    });
  }

  private async loadNovuAgentIntegration(agentId: string, environmentId: string, organizationId: string) {
    const links = await this.agentIntegrationRepository.find(
      {
        _agentId: agentId,
        _environmentId: environmentId,
        _organizationId: organizationId,
      },
      '*'
    );
    if (links.length === 0) {
      throw new NotFoundException('No Novu Email integration linked to this agent.');
    }

    const integrationIds = links.map((l) => l._integrationId);
    const integrations = await this.integrationRepository.find(
      {
        _id: { $in: integrationIds },
        _environmentId: environmentId,
        _organizationId: organizationId,
        providerId: { $in: [...AGENT_INBOX_PROVIDER_IDS] },
        channel: ChannelTypeEnum.EMAIL,
      },
      '_id identifier credentials providerId'
    );
    const integration = pickAgentInboxIntegration(integrations);
    if (!integration) {
      throw new NotFoundException('No Novu Email integration found for this agent.');
    }

    const link = links.find((l) => l._integrationId === integration._id);
    if (!link) {
      throw new NotFoundException('Agent–integration link not found.');
    }

    return { integration, link };
  }
}
