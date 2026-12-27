import { maskChannelEndpoint } from '@novu/application-generic';
import { ChannelEndpointEntity } from '@novu/dal';
import { CredentialsView, presentSecret } from '../../shared/services/credentials-view.service';
import { GetChannelEndpointResponseDto } from './get-channel-endpoint-response.dto';

/**
 * Maps a channel endpoint, its secrets already decrypted by the use case, into the response DTO, with each secret
 * field (the ones encrypted at rest) as the caller's credentials view allows: in full, masked, or as the fill alone.
 */
export function mapChannelEndpointEntityToDto(
  channelEndpoint: ChannelEndpointEntity,
  credentialsView: CredentialsView
): GetChannelEndpointResponseDto {
  return {
    identifier: channelEndpoint.identifier,
    channel: channelEndpoint.channel,
    providerId: channelEndpoint.providerId,
    integrationIdentifier: channelEndpoint.integrationIdentifier,
    connectionIdentifier: channelEndpoint.connectionIdentifier || null,
    subscriberId: channelEndpoint.subscriberId || null,
    contextKeys: channelEndpoint.contextKeys || [],
    type: channelEndpoint.type,
    endpoint: maskChannelEndpoint(channelEndpoint.type, channelEndpoint.endpoint, (value) =>
      presentSecret(credentialsView, value)
    ),
    createdAt: channelEndpoint.createdAt,
    updatedAt: channelEndpoint.updatedAt,
  };
}
