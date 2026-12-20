import { defineRedactor, exceptOwnSubscriber } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { SubscriberFeedResponseDto } from './subscriber-feed-response.dto';

export const SubscriberFeedResponseDtoRedactor = exceptOwnSubscriber(
  defineRedactor<SubscriberFeedResponseDto>(
    {
      _id: 'visible',
      subscriberId: 'visible',
      firstName: DataClassEnum.SUBSCRIBER_PROFILE,
      lastName: DataClassEnum.SUBSCRIBER_PROFILE,
      avatar: DataClassEnum.SUBSCRIBER_PROFILE,
    },
    'SubscriberFeedResponseDto'
  )
);
