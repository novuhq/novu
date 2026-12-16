import { defineRedactor } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { GetChannelEndpointResponseDto } from './get-channel-endpoint-response.dto';

/** The endpoint itself (a phone number, a webhook URL, a routing key, a chat ID) is the subscriber's credential. */
export const GetChannelEndpointResponseDtoRedactor = defineRedactor<GetChannelEndpointResponseDto>(
  {
    identifier: 'visible',
    channel: 'visible',
    providerId: 'visible',
    integrationIdentifier: 'visible',
    connectionIdentifier: 'visible',
    subscriberId: 'visible',
    contextKeys: 'visible',
    type: 'visible',
    endpoint: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
    createdAt: 'visible',
    updatedAt: 'visible',
  },
  'GetChannelEndpointResponseDto'
);
