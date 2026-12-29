import { Injectable } from '@nestjs/common';
import { AgentEntity, AgentIntegrationRepository, AgentRepository, LinkedIntegration } from '@novu/dal';

import { IBaseRepositoryService } from '../base/interfaces/base-repository.interface';

export type SyncableAgent = AgentEntity & { channels: LinkedIntegration[] };

@Injectable()
export class AgentRepositoryAdapter implements IBaseRepositoryService<SyncableAgent> {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository
  ) {}

  async fetchSyncableResources(environmentId: string, organizationId: string): Promise<SyncableAgent[]> {
    const agents = await this.agentRepository.find(
      { _environmentId: environmentId, _organizationId: organizationId },
      '*'
    );

    const links = await this.agentIntegrationRepository.listLinkedIntegrations({
      organizationId,
      environmentId,
      agentIds: agents.map((agent) => agent._id),
    });

    return agents.map((agent) => ({
      ...agent,
      channels: links.filter((link) => link.agentId === agent._id),
    }));
  }

  createResourceMap(resources: SyncableAgent[]): Map<string, SyncableAgent> {
    return new Map(resources.map((agent) => [agent.identifier, agent]));
  }

  getResourceIdentifier(resource: SyncableAgent): string {
    return resource.identifier;
  }
}
