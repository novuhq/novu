import { defineRedactor, listOf, SubscriberResponseDtoRedactor } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { SubscriberFeedResponseDtoRedactor } from '../../subscribers/dtos/subscriber-feed-response.dto.redactor';
import { FeedResponseDto, NotificationFeedItemDto } from './feeds-response.dto';
import {
  ActorFeedItemDtoRedactor,
  MessageCtaRedactor,
  type StoredMessageFields,
} from './message-response.dto.redactor';

/** The stored message's fields the feed item doesn't declare. */
type StoredFeedItemFields = Omit<StoredMessageFields, keyof NotificationFeedItemDto>;

/** Like a message: content follows Message content, payloads follow Payloads, the subscriber Subscriber details. */
export const NotificationFeedItemDtoRedactor = defineRedactor<NotificationFeedItemDto, StoredFeedItemFields>(
  {
    _id: 'visible',
    id: 'visible',
    __v: 'visible',
    _actorId: 'visible',
    _agentId: 'visible',
    stepId: 'visible',
    identifier: 'visible',
    archivedAt: 'visible',
    deleted: 'visible',
    firstSeenDate: 'visible',
    severity: 'visible',
    avatar: DataClassEnum.MESSAGE_CONTENT,
    actorSubscriber: SubscriberResponseDtoRedactor,
    chatWebhookUrl: DataClassEnum.SUBSCRIBER_CREDENTIALS,
    channelData: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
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
