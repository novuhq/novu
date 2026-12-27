import { Injectable, NotFoundException } from '@nestjs/common';
import {
  assertHostHeaderMatchesUrl,
  decryptChannelEndpoint,
  encryptChannelEndpoint,
  InstrumentUsecase,
  restoreMaskedChannelEndpoint,
  validateEndpointForType,
} from '@novu/application-generic';
import { ChannelEndpointEntity, ChannelEndpointRepository } from '@novu/dal';
import { assertNoMaskedSecrets, assertNoMasksForNewUrl } from '../../../shared/services/credentials-view.service';
import { UpdateChannelEndpointCommand } from './update-channel-endpoint.command';

@Injectable()
export class UpdateChannelEndpoint {
  constructor(private readonly channelEndpointRepository: ChannelEndpointRepository) {}

  @InstrumentUsecase()
  async execute(command: UpdateChannelEndpointCommand): Promise<ChannelEndpointEntity> {
    // Check if the channel endpoint exists
    const existingChannelEndpoint = await this.channelEndpointRepository.findOne({
      identifier: command.identifier,
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
    });

    if (!existingChannelEndpoint) {
      throw new NotFoundException(
        `Channel endpoint with identifier "${command.identifier}" not found in environment "${command.environmentId}"`
      );
    }

    // Clients see stored secrets only as masks, and send a mask back to keep its secret. Restored before validating,
    // as a masked url isn't a valid url.
    const { endpoint, unresolvedKeys, urlChangedKeys } = restoreMaskedChannelEndpoint(
      existingChannelEndpoint.type,
      command.endpoint,
      decryptChannelEndpoint(existingChannelEndpoint.type, existingChannelEndpoint.endpoint)
    );
    assertNoMaskedSecrets(unresolvedKeys);
    assertNoMasksForNewUrl(urlChangedKeys);

    // Validate that the new endpoint matches the existing type
    validateEndpointForType(existingChannelEndpoint.type, endpoint);
    assertHostHeaderMatchesUrl(existingChannelEndpoint.type, endpoint);

    const updatedChannelEndpoint = await this.updateChannelEndpoint(command, existingChannelEndpoint, endpoint);

    return updatedChannelEndpoint;
  }

  private async updateChannelEndpoint(
    command: UpdateChannelEndpointCommand,
    existing: ChannelEndpointEntity,
    endpoint: UpdateChannelEndpointCommand['endpoint']
  ): Promise<ChannelEndpointEntity> {
    const channelEndpoint = await this.channelEndpointRepository.findOneAndUpdate(
      {
        identifier: command.identifier,
        _organizationId: command.organizationId,
        _environmentId: command.environmentId,
      },
      {
        endpoint: encryptChannelEndpoint(existing.type, endpoint),
      },
      {
        new: true,
      }
    );

    if (!channelEndpoint) {
      throw new NotFoundException(`Channel endpoint with identifier "${command.identifier}" not found`);
    }

    return {
      ...channelEndpoint,
      endpoint: decryptChannelEndpoint(existing.type, channelEndpoint.endpoint),
    };
  }
}
