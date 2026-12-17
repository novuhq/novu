import { Injectable } from '@nestjs/common';
import { DeleteAgentCommand } from '../../../../agents/management/usecases/delete-agent/delete-agent.command';
import { DeleteAgent } from '../../../../agents/management/usecases/delete-agent/delete-agent.usecase';
import { ISyncContext } from '../../../types/sync.types';
import { IBaseDeleteService } from '../base/interfaces/base-delete.interface';
import { SyncableAgent } from './agent-repository.adapter';

@Injectable()
export class AgentDeleteAdapter implements IBaseDeleteService<SyncableAgent> {
  constructor(private readonly deleteAgent: DeleteAgent) {}

  async deleteResourceFromTarget(context: ISyncContext, resource: SyncableAgent): Promise<void> {
    await this.deleteAgent.execute(
      DeleteAgentCommand.create({
        identifier: resource.identifier,
        environmentId: context.targetEnvironmentId,
        organizationId: context.user.organizationId,
        userId: context.user._id,
      })
    );
  }
}
