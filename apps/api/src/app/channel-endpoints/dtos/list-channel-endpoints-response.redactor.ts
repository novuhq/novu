import { defineRedactor, listOf } from '@novu/application-generic';
import { GetChannelEndpointResponseRedactor } from './get-channel-endpoint-response.redactor';
import { ListChannelEndpointsResponseDto } from './list-channel-endpoints-response.dto';

export const ListChannelEndpointsResponseRedactor = defineRedactor<ListChannelEndpointsResponseDto>(
  {
    data: listOf(GetChannelEndpointResponseRedactor),
    next: 'visible',
    previous: 'visible',
    totalCount: 'visible',
    totalCountCapped: 'visible',
  },
  'ListChannelEndpointsResponseDto'
);
