import { defineRedactor, listOf, when } from '@novu/application-generic';
import { ActorTypeEnum, DataClassEnum } from '@novu/shared';
import { SubscriberFeedResponseDtoRedactor } from '../../subscribers/dtos/subscriber-feed-response.dto.redactor';
import { ActorFeedItemDto, FeedResponseDto, NotificationFeedItemDto } from './feeds-response.dto';
import { MessageCtaRedactor } from './message-response.dto.redactor';

/** A user actor's `data` is the acting subscriber's avatar; a system actor's is an icon the workflow set. */
const ActorFeedItemDtoRedactor = defineRedactor<ActorFeedItemDto>(
  {
    type: 'visible',
    data: when((_data, actor) => actor.type === ActorTypeEnum.USER, DataClassEnum.SUBSCRIBER_PROFILE),
  },
  'ActorFeedItemDto'
);

/** Like a message: content follows Message content, payloads follow Payloads, the subscriber Subscriber details. */
export const NotificationFeedItemDtoRedactor = defineRedactor<NotificationFeedItemDto>(
  {
    _id: 'visible',
    _templateId: 'visible',
    _environmentId: 'visible',
    _messageTemplateId: 'visible',
    _organizationId: 'visible',
    _notificationId: 'visible',
    _subscriberId: 'visible',
    _feedId: 'visible',
    _jobId: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
    actor: ActorFeedItemDtoRedactor,
    subscriber: SubscriberFeedResponseDtoRedactor,
    transactionId: 'visible',
    templateIdentifier: 'visible',
    providerId: 'visible',
    channel: 'visible',
    read: 'visible',
    seen: 'visible',
    archived: 'visible',
    status: 'visible',
    tags: 'visible',
    content: DataClassEnum.MESSAGE_CONTENT,
    subject: DataClassEnum.MESSAGE_CONTENT,
    cta: MessageCtaRedactor,
    data: { block: DataClassEnum.MESSAGE_CONTENT },
    deviceTokens: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
    payload: { block: DataClassEnum.PAYLOAD },
    overrides: { block: DataClassEnum.PAYLOAD },
  },
  'NotificationFeedItemDto'
);

export const FeedResponseDtoRedactor = defineRedactor<FeedResponseDto>(
  {
    data: listOf(NotificationFeedItemDtoRedactor),
    totalCount: 'visible',
    hasMore: 'visible',
    pageSize: 'visible',
    page: 'visible',
  },
  'FeedResponseDto'
);
