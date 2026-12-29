import { defineRedactor, exceptOwnSubscriber, when } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import {
  InboxActionDto,
  InboxNotificationDto,
  InboxSubscriberResponseDto,
  RedirectDto,
} from './inbox-notification.dto';

const InboxSubscriberResponseDtoRedactor = exceptOwnSubscriber(
  defineRedactor<InboxSubscriberResponseDto>(
    {
      id: 'visible',
      subscriberId: 'visible',
      firstName: DataClassEnum.SUBSCRIBER_PROFILE,
      lastName: DataClassEnum.SUBSCRIBER_PROFILE,
      avatar: DataClassEnum.SUBSCRIBER_PROFILE,
    },
    'InboxSubscriberResponseDto'
  )
);

const RedirectDtoRedactor = defineRedactor<RedirectDto>(
  { url: DataClassEnum.MESSAGE_CONTENT, target: 'visible' },
  'RedirectDto'
);

const InboxActionDtoRedactor = defineRedactor<InboxActionDto>(
  { label: DataClassEnum.MESSAGE_CONTENT, isCompleted: 'visible', redirect: RedirectDtoRedactor },
  'InboxActionDto'
);

/**
 * Subject, body, avatar, actions and redirect follow Message content; the recipient's names and avatar follow
 * Subscriber details. `data` is the step's data, or the trigger payload itself for a v0 workflow without any, so it's
 * hidden whole with Message content and otherwise follows Payloads. Read state, timing, tags, severity and the
 * workflow stay.
 */
export const InboxNotificationDtoRedactor = defineRedactor<InboxNotificationDto>(
  {
    id: 'visible',
    transactionId: 'visible',
    subject: DataClassEnum.MESSAGE_CONTENT,
    body: DataClassEnum.MESSAGE_CONTENT,
    avatar: DataClassEnum.MESSAGE_CONTENT,
    primaryAction: InboxActionDtoRedactor,
    secondaryAction: InboxActionDtoRedactor,
    redirect: RedirectDtoRedactor,
    data: when(
      (_data, _notification, policy) => policy.modes[DataClassEnum.MESSAGE_CONTENT] !== 'visible',
      { block: DataClassEnum.MESSAGE_CONTENT },
      { block: DataClassEnum.PAYLOAD }
    ),
    to: InboxSubscriberResponseDtoRedactor,
    isRead: 'visible',
    isSeen: 'visible',
    isArchived: 'visible',
    isSnoozed: 'visible',
    snoozedUntil: 'visible',
    deliveredAt: 'visible',
    createdAt: 'visible',
    readAt: 'visible',
    firstSeenAt: 'visible',
    archivedAt: 'visible',
    channelType: 'visible',
    tags: 'visible',
    workflow: 'visible',
    severity: 'visible',
  },
  'InboxNotificationDto'
);
