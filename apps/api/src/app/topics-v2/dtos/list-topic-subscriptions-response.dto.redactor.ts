import { defineRedactor, listOf } from '@novu/application-generic';
import { ListTopicSubscriptionsResponseDto } from './list-topic-subscriptions-response.dto';
import { TopicSubscriptionResponseDtoRedactor } from './topic-subscription-response.dto.redactor';

export const ListTopicSubscriptionsResponseDtoRedactor = defineRedactor<ListTopicSubscriptionsResponseDto>(
  {
    data: listOf(TopicSubscriptionResponseDtoRedactor),
    next: 'visible',
    previous: 'visible',
    totalCount: 'visible',
    totalCountCapped: 'visible',
  },
  'ListTopicSubscriptionsResponseDto'
);
