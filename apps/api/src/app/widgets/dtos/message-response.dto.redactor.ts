import { arrayOf, defineRedactor, listOf, SubscriberResponseDtoRedactor } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import {
  MessageAction,
  MessageActionResult,
  MessageButton,
  MessageCTA,
  MessageResponseDto,
  MessagesResponseDto,
} from './message-response.dto';

const MessageButtonRedactor = defineRedactor<MessageButton>(
  {
    type: 'visible',
    content: DataClassEnum.MESSAGE_CONTENT,
    resultContent: DataClassEnum.MESSAGE_CONTENT,
  },
  'MessageButton'
);

const MessageActionResultRedactor = defineRedactor<MessageActionResult>(
  {
    type: 'visible',
    payload: { block: DataClassEnum.MESSAGE_CONTENT },
  },
  'MessageActionResult'
);

const MessageActionRedactor = defineRedactor<MessageAction>(
  {
    status: 'visible',
    buttons: arrayOf(MessageButtonRedactor),
    result: MessageActionResultRedactor,
  },
  'MessageAction'
);

/** The call to action's URL, button labels and result follow Message content; its type and status stay. */
export const MessageCtaRedactor = defineRedactor<MessageCTA>(
  {
    type: 'visible',
    data: { block: DataClassEnum.MESSAGE_CONTENT },
    action: MessageActionRedactor,
  },
  'MessageCTA'
);

export const MessageResponseDtoRedactor = defineRedactor<MessageResponseDto>(
  {
    _id: 'visible',
    _templateId: 'visible',
    _environmentId: 'visible',
    _messageTemplateId: 'visible',
    _organizationId: 'visible',
    _notificationId: 'visible',
    _subscriberId: 'visible',
    _feedId: 'visible',
    subscriber: SubscriberResponseDtoRedactor,
    template: 'visible',
    templateIdentifier: 'visible',
    transactionId: 'visible',
    createdAt: 'visible',
    deliveredAt: 'visible',
    lastSeenDate: 'visible',
    lastReadDate: 'visible',
    snoozedUntil: 'visible',
    channel: 'visible',
    providerId: 'visible',
    read: 'visible',
    seen: 'visible',
    status: 'visible',
    errorId: 'visible',
    errorText: 'visible',
    contextKeys: 'visible',
    subject: DataClassEnum.MESSAGE_CONTENT,
    title: DataClassEnum.MESSAGE_CONTENT,
    content: { block: DataClassEnum.MESSAGE_CONTENT },
    cta: MessageCtaRedactor,
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
    directWebhookUrl: DataClassEnum.SUBSCRIBER_CREDENTIALS,
    deviceTokens: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
    payload: { block: DataClassEnum.PAYLOAD },
    overrides: { block: DataClassEnum.PAYLOAD },
  },
  'MessageResponseDto'
);

export const MessagesResponseDtoRedactor = defineRedactor<MessagesResponseDto>(
  {
    data: listOf(MessageResponseDtoRedactor),
    totalCount: 'visible',
    hasMore: 'visible',
    pageSize: 'visible',
    page: 'visible',
  },
  'MessagesResponseDto'
);
