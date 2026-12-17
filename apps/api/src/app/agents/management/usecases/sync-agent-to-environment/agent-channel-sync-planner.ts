import { Injectable } from '@nestjs/common';
import { IntegrationRepository } from '@novu/dal';

type Channel = { identifier: string };

export type AgentChannelSyncPlan<T extends Channel> = {
  link: T[];
  unlink: T[];
  /** The target channels publishing manages, so the ones a diff compares with the source. */
  managedTargetChannels: T[];
};

/**
 * Publishing manages only the target channels whose integration identifier exists in the source environment. A target
 * link to an integration the source environment doesn't have was made in the target (a webhook heal, a quick setup,
 * an identifier renamed in the source since), and publishing keeps it.
 */
@Injectable()
export class AgentChannelSyncPlanner {
  constructor(private readonly integrationRepository: IntegrationRepository) {}

  async plan<T extends Channel>(params: {
    sourceChannels: T[];
    targetChannels: T[];
    sourceEnvironmentId: string;
    organizationId: string;
  }): Promise<AgentChannelSyncPlan<T>> {
    const sourceIdentifiers = new Set(params.sourceChannels.map((channel) => channel.identifier));
    const targetIdentifiers = new Set(params.targetChannels.map((channel) => channel.identifier));
    const targetOnly = params.targetChannels.filter((channel) => !sourceIdentifiers.has(channel.identifier));
    const knownToSource = await this.identifiersInEnvironment(
      targetOnly.map((channel) => channel.identifier),
      params.sourceEnvironmentId,
      params.organizationId
    );

    return {
      link: params.sourceChannels.filter((channel) => !targetIdentifiers.has(channel.identifier)),
      unlink: targetOnly.filter((channel) => knownToSource.has(channel.identifier)),
      managedTargetChannels: params.targetChannels.filter(
        (channel) => sourceIdentifiers.has(channel.identifier) || knownToSource.has(channel.identifier)
      ),
    };
  }

  private async identifiersInEnvironment(
    identifiers: string[],
    environmentId: string,
    organizationId: string
  ): Promise<Set<string>> {
    if (identifiers.length === 0) {
      return new Set();
    }

    const integrations = await this.integrationRepository.find(
      { _environmentId: environmentId, _organizationId: organizationId, identifier: { $in: identifiers } },
      'identifier'
    );

    return new Set(integrations.map((integration) => integration.identifier));
  }
}
