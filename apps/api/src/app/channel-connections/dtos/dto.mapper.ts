import { decryptChannelConnectionAuth } from '@novu/application-generic';
import { ChannelConnectionEntity } from '@novu/dal';
import { ChatProviderIdEnum } from '@novu/shared';
import { CredentialsView, presentSecret } from '../../shared/services/credentials-view.service';
import { GetChannelConnectionResponseDto } from './get-channel-connection-response.dto';

/**
 * Maps a stored `ChannelConnectionEntity` into the public-facing response DTO.
 *
 * `auth` is encrypted at rest (see `encryptChannelConnectionAuth` on the write path), so we decrypt here and return
 * the access token as the caller's credentials view allows: in full, masked, or as the fill alone. A connection to
 * the Novu-managed demo Slack app holds Novu's own token, which no caller gets. The decrypt helper is idempotent, so
 * legacy unencrypted records pass through unchanged.
 */
export function mapChannelConnectionEntityToDto(
  channelConnection: ChannelConnectionEntity,
  credentialsView: CredentialsView
): GetChannelConnectionResponseDto {
  const decryptedAuth = decryptChannelConnectionAuth(channelConnection.auth);
  const view = channelConnection.providerId === ChatProviderIdEnum.Novu ? 'none' : credentialsView;

  return {
    identifier: channelConnection.identifier,
    channel: channelConnection.channel,
    providerId: channelConnection.providerId,
    integrationIdentifier: channelConnection.integrationIdentifier,
    subscriberId: channelConnection.subscriberId || null,
    contextKeys: channelConnection.contextKeys || [],
    workspace: channelConnection.workspace,
    auth: {
      accessToken: presentSecret(view, decryptedAuth?.accessToken ?? ''),
    },
    createdAt: channelConnection.createdAt,
    updatedAt: channelConnection.updatedAt,
  };
}
