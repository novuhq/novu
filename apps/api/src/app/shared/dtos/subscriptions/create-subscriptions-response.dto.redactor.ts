import { defineRedactor, exceptOwnSubscriber, listOf } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import {
  CreateSubscriptionsResponseDto,
  SubscriberDto,
  SubscriptionResponseDto,
} from './create-subscriptions-response.dto';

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
    'SubscriptionSubscriberDto'
  )
);

/** The subscriber's names, email and avatar follow Subscriber details; the topic, its data and preferences stay. */
export const SubscriptionResponseDtoRedactor = defineRedactor<SubscriptionResponseDto>(
  {
    _id: 'visible',
    identifier: 'visible',
    name: 'visible',
    topic: 'visible',
    subscriber: SubscriberDtoRedactor,
    preferences: 'visible',
    contextKeys: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
  },
  'SubscriptionResponseDto'
);

export const CreateSubscriptionsResponseDtoRedactor = defineRedactor<CreateSubscriptionsResponseDto>(
  {
    data: listOf(SubscriptionResponseDtoRedactor),
    meta: 'visible',
    errors: 'visible',
  },
  'CreateSubscriptionsResponseDto'
);
