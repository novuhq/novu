import { defineRedactor, exceptOwnSubscriber, listOf } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import {
  DeleteTopicSubscriptionsResponseDto,
  SubscriberDto,
  SubscriptionDto,
} from './delete-topic-subscriptions-response.dto';

const SubscriberDtoRedactor = exceptOwnSubscriber(
  defineRedactor<SubscriberDto>(
    {
      _id: 'visible',
      subscriberId: 'visible',
      firstName: DataClassEnum.SUBSCRIBER_PROFILE,
      lastName: DataClassEnum.SUBSCRIBER_PROFILE,
      email: DataClassEnum.SUBSCRIBER_PROFILE,
      avatar: DataClassEnum.SUBSCRIBER_PROFILE,
      createdAt: 'visible',
      updatedAt: 'visible',
    },
    'DeletedSubscriptionSubscriberDto'
  )
);

const SubscriptionDtoRedactor = defineRedactor<SubscriptionDto>(
  {
    _id: 'visible',
    identifier: 'visible',
    topic: 'visible',
    subscriber: SubscriberDtoRedactor,
    contextKeys: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
  },
  'DeletedSubscriptionDto'
);

export const DeleteTopicSubscriptionsResponseDtoRedactor = defineRedactor<DeleteTopicSubscriptionsResponseDto>(
  {
    data: listOf(SubscriptionDtoRedactor),
    meta: 'visible',
    errors: 'visible',
  },
  'DeleteTopicSubscriptionsResponseDto'
);
