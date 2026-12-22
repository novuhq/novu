import { Injectable } from '@nestjs/common';

import {
  SyncAgentToEnvironment,
  SyncAgentToEnvironmentCommand,
} from '../../../../agents/management/usecases/sync-agent-to-environment';
import { ISyncContext } from '../../../types/sync.types';
import { IBaseSyncService } from '../base/interfaces/base-sync.interface';
import { SyncableAgent } from './agent-repository.adapter';

@Injectable()
export class AgentSyncAdapter implements IBaseSyncService<SyncableAgent> {
  constructor(private readonly syncAgentToEnvironment: SyncAgentToEnvironment) {}

  async syncResourceToTarget(context: ISyncContext, resource: SyncableAgent): Promise<string> {
    return this.syncAgentToEnvironment.execute(
      SyncAgentToEnvironmentCommand.create({
        agentIdentifier: resource.identifier,
        environmentId: context.sourceEnvironmentId,
        targetEnvironmentId: context.targetEnvironmentId,
        organizationId: context.user.organizationId,
        userId: context.user._id,
      })
    );
  }
}
