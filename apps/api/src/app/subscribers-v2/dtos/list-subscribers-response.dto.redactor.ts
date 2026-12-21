import { defineRedactor, listOf, SubscriberResponseDtoRedactor } from '@novu/application-generic';
import { ListSubscribersResponseDto } from './list-subscribers-response.dto';

export const ListSubscribersResponseDtoRedactor = defineRedactor<ListSubscribersResponseDto>(
  {
    data: listOf(SubscriberResponseDtoRedactor),
    next: 'visible',
    previous: 'visible',
    totalCount: 'visible',
    totalCountCapped: 'visible',
  },
  'ListSubscribersResponseDto'
);
