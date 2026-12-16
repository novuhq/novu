import { defineRedactor, listOf } from '@novu/application-generic';
import { GetChannelConnectionResponseRedactor } from './get-channel-connection-response.redactor';
import { ListChannelConnectionsResponseDto } from './list-channel-connections-response.dto';

export const ListChannelConnectionsResponseRedactor = defineRedactor<ListChannelConnectionsResponseDto>(
  {
    data: listOf(GetChannelConnectionResponseRedactor),
    next: 'visible',
    previous: 'visible',
    totalCount: 'visible',
    totalCountCapped: 'visible',
  },
  'ListChannelConnectionsResponseDto'
);
