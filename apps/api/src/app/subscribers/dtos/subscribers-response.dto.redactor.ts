import { defineRedactor, listOf, SubscriberResponseDtoRedactor } from '@novu/application-generic';
import { SubscribersResponseDto } from './subscribers-response.dto';

export const SubscribersResponseDtoRedactor = defineRedactor<SubscribersResponseDto>(
  {
    data: listOf(SubscriberResponseDtoRedactor),
    page: 'visible',
    hasMore: 'visible',
    pageSize: 'visible',
  },
  'SubscribersResponseDto'
);
