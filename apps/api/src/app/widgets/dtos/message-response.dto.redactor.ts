import {
  arrayOf,
  defineRedactor,
  type FieldRules,
  listOf,
  type SubscriberResponseDto,
  SubscriberResponseDtoRedactor,
  when,
} from '@novu/application-generic';
import type { MessageEntity } from '@novu/dal';
import { ActorTypeEnum, DataClassEnum, type IMessageButton } from '@novu/shared';
import { ActorFeedItemDto } from './feeds-response.dto';
import {
  MessageAction,
  MessageActionResult,
  MessageButton,
  MessageCTA,
  MessageResponseDto,
  MessagesResponseDto,
} from './message-response.dto';

/**
 * Fields of the stored message the message routes return without their DTO declaring them, among them the virtual
 * `id` and the version key. Without a rule the engine would hide them whatever the options.
 */
type UndeclaredMessageFields = Pick<
  MessageEntity,
  | '_jobId'
  | '_actorId'
  | '_agentId'
  | 'stepId'
  | 'identifier'
  | 'updatedAt'
  | 'archived'
  | 'archivedAt'
  | 'deleted'
  | 'firstSeenDate'
  | 'tags'
  | 'severity'
  | 'avatar'
  | 'actor'
  | 'chatWebhookUrl'
  | 'channelData'
  | 'data'
> & {
  id?: string;
  __v?: number;
  /** Populated with the subscriber fields the response DTO describes. */
  actorSubscriber?: SubscriberResponseDto;
};

/** Actors whose `data` is an icon the workflow set, or nothing. */
const SYSTEM_ACTOR_TYPES: ReadonlySet<string> = new Set([
  ActorTypeEnum.NONE,
  ActorTypeEnum.SYSTEM_ICON,
  ActorTypeEnum.SYSTEM_CUSTOM,
]);

/** A system actor's `data` is an icon the workflow set; a user actor's, or any other, is the acting subscriber's avatar. */
export const ActorFeedItemDtoRedactor = defineRedactor<ActorFeedItemDto>(
  {
    type: 'visible',
    data: when((_data, actor) => SYSTEM_ACTOR_TYPES.has(actor.type), 'visible', DataClassEnum.SUBSCRIBER_PROFILE),
  },
  'ActorFeedItemDto'
);

/** Rules for the stored message's undeclared fields, shared by the message and feed redactors. */
export const UNDECLARED_MESSAGE_FIELD_RULES: FieldRules<UndeclaredMessageFields> = {
  id: 'visible',
  __v: 'visible',
  _jobId: 'visible',
  _actorId: 'visible',
  _agentId: 'visible',
  stepId: 'visible',
  identifier: 'visible',
  updatedAt: 'visible',
  archived: 'visible',
  archivedAt: 'visible',
  deleted: 'visible',
  firstSeenDate: 'visible',
  tags: 'visible',
  severity: 'visible',
  avatar: DataClassEnum.MESSAGE_CONTENT,
  data: { block: DataClassEnum.MESSAGE_CONTENT },
  actor: ActorFeedItemDtoRedactor,
  actorSubscriber: SubscriberResponseDtoRedactor,
  chatWebhookUrl: DataClassEnum.SUBSCRIBER_CREDENTIALS,
  channelData: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
};

/** A stored button also carries its link and target, which the DTO leaves out. */
const UNDECLARED_BUTTON_FIELD_RULES: FieldRules<Pick<IMessageButton, 'url' | 'target'>> = {
  url: DataClassEnum.MESSAGE_CONTENT,
  target: 'visible',
};

const MessageButtonRedactor = defineRedactor<MessageButton>(
  {
    ...UNDECLARED_BUTTON_FIELD_RULES,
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
    ...UNDECLARED_MESSAGE_FIELD_RULES,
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
