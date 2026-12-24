import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, AuditLogService } from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  AgentRepository,
  EnvironmentRepository,
  type IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { AuditActionEnum, EnvironmentTypeEnum } from '@novu/shared';
import { NovuEmailCleanupService } from '../../../email/novu-email/cleanup-novu-email/cleanup-novu-email.service';
import { trackAgentIntegrationRemoved } from '../../../shared/analytics/agent-analytics';
import { agentIntegrationDetails, agentResource } from '../../../shared/util/agent-audit';
import { RemoveAgentIntegrationCommand } from './remove-agent-integration.command';

@Injectable()
export class RemoveAgentIntegration {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly environmentRepository: EnvironmentRepository,
    private readonly cleanupNovuEmail: NovuEmailCleanupService,
    private readonly analyticsService: AnalyticsService,
    private readonly integrationRepository: IntegrationRepository,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: RemoveAgentIntegrationCommand): Promise<void> {
    await this.assertNotProductionEnvironment(command.environmentId, command.organizationId);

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

    // Read before the transaction, whose cleanup removes a Novu inbox together with its link.
    const audit = await this.auditLogService.forOrganization(command.organizationId);
    const linkedIntegration = await audit.read(() => this.findLinkedIntegration(command, agent._id));

    await this.agentIntegrationRepository.withTransaction(async (session) => {
      // Soft delete: the tombstoned link lets the inbound-webhook heal distinguish
      // a deliberate disconnect from a never-linked orphan, so platform webhooks
      // that still target this integration cannot resurrect the channel.
      const disconnected = await this.agentIntegrationRepository.softDisconnect({
        agentIntegrationId: command.agentIntegrationId,
        agentId: agent._id,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        session,
      });

      if (!disconnected) {
        throw new NotFoundException(
          `Agent-integration link "${command.agentIntegrationId}" was not found for this agent.`
        );
      }

      await this.cleanupNovuEmail.cleanupForIntegration(
        agent._id,
        disconnected._integrationId,
        command.environmentId,
        command.organizationId,
        session
      );
    });

    await audit.record(() => ({
      action: AuditActionEnum.AGENT_INTEGRATION_REMOVED,
      environmentId: command.environmentId,
      resource: agentResource(agent),
      ...(linkedIntegration ? { details: agentIntegrationDetails(linkedIntegration) } : {}),
    }));

    trackAgentIntegrationRemoved(this.analyticsService, {
      userId: command.userId,
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      agentIdentifier: command.agentIdentifier,
      agentIntegrationId: command.agentIntegrationId,
    });
  }

  /** The integration the link points at, as it is before the link goes; only its id when the integration is gone. */
  private async findLinkedIntegration(
    command: RemoveAgentIntegrationCommand,
    agentId: string
  ): Promise<
    (Pick<IntegrationEntity, '_id'> & Partial<Pick<IntegrationEntity, 'identifier' | 'name' | 'providerId'>>) | null
  > {
    const link = await this.agentIntegrationRepository.findOne(
      {
        _id: command.agentIntegrationId,
        _agentId: agentId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_integrationId']
    );

    if (!link) {
      return null;
    }

    const integration = await this.integrationRepository.findOne(
      { _id: link._integrationId, _environmentId: command.environmentId, _organizationId: command.organizationId },
      '_id identifier name providerId'
    );

    return integration ?? { _id: link._integrationId };
  }

  private async assertNotProductionEnvironment(environmentId: string, organizationId: string): Promise<void> {
    const environment = await this.environmentRepository.findOne(
      { _id: environmentId, _organizationId: organizationId },
      ['type', 'name']
    );

    if (environment?.type === EnvironmentTypeEnum.PROD) {
      throw new ForbiddenException('Agent integrations cannot be removed in production environments.');
    }
  }
}
