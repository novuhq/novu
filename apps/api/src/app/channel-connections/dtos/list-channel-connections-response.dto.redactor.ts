import { defineRedactor, listOf } from '@novu/application-generic';
import { GetChannelConnectionResponseDtoRedactor } from './get-channel-connection-response.dto.redactor';
import { ListChannelConnectionsResponseDto } from './list-channel-connections-response.dto';

export const ListChannelConnectionsResponseDtoRedactor = defineRedactor<ListChannelConnectionsResponseDto>(
  {
    data: listOf(GetChannelConnectionResponseDtoRedactor),
    next: 'visible',
    previous: 'visible',
    totalCount: 'visible',
    totalCountCapped: 'visible',
  },
  'ListChannelConnectionsResponseDto'
);
