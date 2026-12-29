import { defineRedactor } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { GetChannelConnectionResponseDto } from './get-channel-connection-response.dto';
import { WorkspaceDto } from './shared.dto';

/** The workspace's IDs stay; its name came with the connection's credentials. */
const WorkspaceDtoRedactor = defineRedactor<WorkspaceDto>(
  {
    id: 'visible',
    name: DataClassEnum.SUBSCRIBER_CREDENTIALS,
    botUserId: 'visible',
  },
  'WorkspaceDto'
);

/** The connection's tokens are the subscriber's credentials. */
export const GetChannelConnectionResponseDtoRedactor = defineRedactor<GetChannelConnectionResponseDto>(
  {
    identifier: 'visible',
    channel: 'visible',
    providerId: 'visible',
    integrationIdentifier: 'visible',
    subscriberId: 'visible',
    contextKeys: 'visible',
    workspace: WorkspaceDtoRedactor,
    auth: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
    createdAt: 'visible',
    updatedAt: 'visible',
  },
  'GetChannelConnectionResponseDto'
);
