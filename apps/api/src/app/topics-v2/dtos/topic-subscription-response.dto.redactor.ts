import { defineRedactor, exceptOwnSubscriber } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { SubscriberDto, TopicSubscriptionResponseDto } from './topic-subscription-response.dto';

const SubscriberDtoRedactor = exceptOwnSubscriber(
  defineRedactor<SubscriberDto>(
    {
      _id: 'visible',
      subscriberId: 'visible',
      firstName: DataClassEnum.SUBSCRIBER_PROFILE,
      lastName: DataClassEnum.SUBSCRIBER_PROFILE,
      email: DataClassEnum.SUBSCRIBER_PROFILE,
      avatar: DataClassEnum.SUBSCRIBER_PROFILE,
    },
    'TopicSubscriberDto'
  )
);

/** The subscriber's names, email and avatar follow Subscriber details; the topic, its data and preferences stay. */
export const TopicSubscriptionResponseDtoRedactor = defineRedactor<TopicSubscriptionResponseDto>(
  {
    _id: 'visible',
    identifier: 'visible',
    createdAt: 'visible',
    topic: 'visible',
    subscriber: SubscriberDtoRedactor,
    contextKeys: 'visible',
    preferences: 'visible',
  },
  'TopicSubscriptionResponseDto'
);
