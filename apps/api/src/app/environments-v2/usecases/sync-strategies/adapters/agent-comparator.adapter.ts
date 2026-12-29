import { Injectable } from '@nestjs/common';
import { UserSessionData } from '@novu/shared';
import { diff } from 'deep-object-diff';

import { AgentChannelSyncPlanner } from '../../../../agents/management/usecases/sync-agent-to-environment/agent-channel-sync-planner';
import { IResourceDiff } from '../../../types/sync.types';
import { IBaseComparator } from '../base/interfaces/base-comparator.interface';
import { SyncableAgent } from './agent-repository.adapter';

type AgentSnapshot = Pick<SyncableAgent, 'name' | 'description' | 'behavior'> & { channels: string[] };

function toSnapshot(agent: SyncableAgent, channels: SyncableAgent['channels']): AgentSnapshot {
  return {
    name: agent.name,
    description: agent.description,
    behavior: agent.behavior,
    channels: channels.map((channel) => `${channel.identifier} (${channel.providerId})`).sort(),
  };
}

@Injectable()
export class AgentComparatorAdapter implements IBaseComparator<SyncableAgent> {
  constructor(private readonly channelSyncPlanner: AgentChannelSyncPlanner) {}

  async compareResources(
    sourceResource: SyncableAgent,
    targetResource: SyncableAgent,
    _: UserSessionData
  ): Promise<{
    resourceChanges: {
      previous: Record<string, unknown> | null;
      new: Record<string, unknown> | null;
    } | null;
    otherDiffs?: IResourceDiff[];
  }> {
    const { managedTargetChannels } = await this.channelSyncPlanner.plan({
      sourceChannels: sourceResource.channels,
      targetChannels: targetResource.channels,
      sourceEnvironmentId: sourceResource._environmentId,
      organizationId: sourceResource._organizationId,
    });
    const sourceSnapshot = toSnapshot(sourceResource, sourceResource.channels);
    const targetSnapshot = toSnapshot(targetResource, managedTargetChannels);
    const differences = diff(targetSnapshot, sourceSnapshot);

    if (Object.keys(differences).length === 0) {
      return { resourceChanges: null };
    }

    return {
      resourceChanges: {
        previous: targetSnapshot as Record<string, unknown>,
        new: sourceSnapshot as Record<string, unknown>,
      },
    };
  }
}
