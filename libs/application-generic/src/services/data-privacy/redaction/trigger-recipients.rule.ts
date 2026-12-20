import { DataClassEnum, type ISubscribersDefine, type ITopic, TriggerRecipientsTypeEnum } from '@novu/shared';
import type { SubscriberTopicPreference } from '../../../dtos/subscriber-topic-preference.dto';
import { arrayOf, defineRedactor, type RedactableValue, redactorOf, when } from './redactor';

/**
 * A subscriber in `to` or `actor`: the profile and custom data follow Subscriber details; the IDs, locale, timezone and
 * the topics a run reached them through (topic and subscription IDs and keys) stay.
 */
const SubscriberRecipientRedactor = defineRedactor<
  ISubscribersDefine & { type?: TriggerRecipientsTypeEnum; topics?: SubscriberTopicPreference[] }
>(
  {
    type: 'visible',
    subscriberId: 'visible',
    locale: 'visible',
    timezone: 'visible',
    topics: 'visible',
    firstName: DataClassEnum.SUBSCRIBER_PROFILE,
    lastName: DataClassEnum.SUBSCRIBER_PROFILE,
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
    avatar: DataClassEnum.SUBSCRIBER_PROFILE,
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
    channels: { block: DataClassEnum.SUBSCRIBER_CREDENTIALS },
  },
  'TriggerSubscriberRecipient'
);

/** A topic in `to`: its key and the subscriber IDs it excludes stay. */
const TopicRecipientRedactor = defineRedactor<ITopic>(
  { type: 'visible', topicKey: 'visible', exclude: 'visible' },
  'TriggerTopicRecipient'
);

// Recipients are read by their shape at run time, whatever their field's type says.
const isSubscriberId = (recipient: RedactableValue) => typeof recipient === 'string';

const isTopic = (recipient: RedactableValue) =>
  typeof recipient === 'object' &&
  recipient !== null &&
  (recipient as { type?: unknown }).type === TriggerRecipientsTypeEnum.TOPIC;

/** One recipient: a subscriber ID or a topic stays; a subscriber given with details hides them. */
const TRIGGER_RECIPIENT = when(
  isSubscriberId,
  'visible',
  when(isTopic, TopicRecipientRedactor, SubscriberRecipientRedactor)
);

const TRIGGER_RECIPIENTS = when(
  (recipients: RedactableValue) => Array.isArray(recipients),
  arrayOf<RedactableValue>(TRIGGER_RECIPIENT),
  TRIGGER_RECIPIENT
);

/**
 * A trigger's recipients (`to`, `actor`), one or a list, wherever they're kept: a subscriber ID or a topic stays, a
 * subscriber's details follow Subscriber details and their channel credentials Subscriber credentials, and a key no
 * rule covers is hidden.
 */
export const TriggerRecipientsRedactor = redactorOf(TRIGGER_RECIPIENTS, 'TriggerRecipients');
