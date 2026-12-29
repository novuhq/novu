import { defineRedactor, listOf } from '@novu/application-generic';
import { GetChannelEndpointResponseDtoRedactor } from './get-channel-endpoint-response.dto.redactor';
import { ListChannelEndpointsResponseDto } from './list-channel-endpoints-response.dto';

export const ListChannelEndpointsResponseDtoRedactor = defineRedactor<ListChannelEndpointsResponseDto>(
  {
    data: listOf(GetChannelEndpointResponseDtoRedactor),
    next: 'visible',
    previous: 'visible',
    totalCount: 'visible',
    totalCountCapped: 'visible',
  },
  'ListChannelEndpointsResponseDto'
);
