import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, AuditLogService, resolveAgentRuntime } from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  AgentRepository,
  IntegrationRepository,
  NotificationTemplateRepository,
} from '@novu/dal';
import { AgentRuntimeProviderIdEnum, AuditActionEnum } from '@novu/shared';
import { NovuEmailCleanupService } from '../../../email/novu-email/cleanup-novu-email/cleanup-novu-email.service';
import { trackAgentDeleted } from '../../../shared/analytics/agent-analytics';
import { agentResource } from '../../../shared/util/agent-audit';
import { DeleteAgentCommand } from './delete-agent.command';

@Injectable()
export class DeleteAgent {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly workflowRepository: NotificationTemplateRepository,
    private readonly cleanupNovuEmail: NovuEmailCleanupService,
    private readonly analyticsService: AnalyticsService,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: DeleteAgentCommand): Promise<void> {
    const agent = await this.agentRepository.findOne(
      {
        identifier: command.identifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_id', 'identifier', 'name', 'runtime', 'managedRuntime']
    );

    if (!agent) {
      throw new NotFoundException(`Agent with identifier "${command.identifier}" was not found.`);
    }

    if (agent.runtime === 'human_relay') {
      throw new ForbiddenException('System human-relay agents cannot be deleted.');
    }

    const shouldDeleteFromProvider = command.deleteFromProvider === true;

    if (agent.runtime === 'managed' && agent.managedRuntime && shouldDeleteFromProvider) {
      await this.deleteFromProvider(agent.managedRuntime, command);
    }

    await this.agentRepository.withTransaction(async (session) => {
      await this.workflowRepository.update(
        {
          _environmentId: command.environmentId,
          _organizationId: command.organizationId,
          'agent.identifier': command.identifier,
        },
        { $set: { agent: null } },
        { session }
      );

      await this.cleanupNovuEmail.cleanupForAgent(agent._id, command.environmentId, command.organizationId, session);

      await this.agentIntegrationRepository.delete(
        {
          _agentId: agent._id,
          _environmentId: command.environmentId,
          _organizationId: command.organizationId,
        },
        { session }
      );

      await this.agentRepository.delete(
        {
          _id: agent._id,
          _environmentId: command.environmentId,
          _organizationId: command.organizationId,
        },
        { session }
      );
    });

    // Its links, inbox and routes go with it: one deleted agent.
    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.AGENT_DELETED,
      environmentId: command.environmentId,
      resource: agentResource(agent),
    }));

    trackAgentDeleted(this.analyticsService, {
      userId: command.userId,
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      agentId: agent._id,
      agentIdentifier: command.identifier,
    });
  }

  private async deleteFromProvider(
    managedRuntime: { providerId: string; _integrationId: string; externalAgentId: string },
    command: DeleteAgentCommand
  ): Promise<void> {
    // Demo agents share Novu's Anthropic account; upstream archive is skipped to avoid
    // cross-tenant deletes when a foreign externalAgentId is linked. Orphans are
    // cleaned up by platform maintenance.
    if (managedRuntime.providerId === AgentRuntimeProviderIdEnum.NovuAnthropic) {
      return;
    }

    const integration = await this.integrationRepository.findOne(
      {
        _id: managedRuntime._integrationId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['credentials']
    );

    if (!integration) {
      return;
    }

    const resolved = resolveAgentRuntime(managedRuntime.providerId, integration.credentials);

    if (!resolved) {
      return;
    }

    await resolved.provider.deleteAgent(managedRuntime.externalAgentId);
  }
}
