import { defineRedactor, type RedactableValue, type RestrictedRedactionPolicy } from '@novu/application-generic';
import { DataClassEnum, HIDDEN_VALUE, type HideMode, TriggerRecipientsTypeEnum } from '@novu/shared';
import type {
  BulkTriggerEventDto,
  SubscriberPayloadDto,
  TopicPayloadDto,
  TriggerEventRequestDto,
  TriggerEventToAllRequestDto,
} from '../../events/dtos';

/**
 * Hide's rules for the free-form JSON a trigger request carries (its recipients and its body, as a request log stores
 * it), which no response DTO describes, so they're walked here key by key. Each table names every field of the
 * request DTO it covers, so a new field fails the build until it gets a rule; a key no rule covers is hidden whole.
 */

type JsonObject = Record<string, RedactableValue>;

/** How the value under a key is shown: as it is, as the data class it holds, or by a rule of its own. */
type KeyRule =
  | 'visible'
  | DataClassEnum
  | ((value: RedactableValue, policy: RestrictedRedactionPolicy) => RedactableValue);

const hideWhole: KeyRule = (value, policy) => hideAtMode(value, 'all', policy);

/** A subscriber in `to` or `actor`: the profile and custom data follow Subscriber details; the IDs, locale and timezone stay. */
const SUBSCRIBER_RECIPIENT: Record<keyof SubscriberPayloadDto | 'type', KeyRule> = {
  type: 'visible',
  subscriberId: 'visible',
  locale: 'visible',
  timezone: 'visible',
  firstName: DataClassEnum.SUBSCRIBER_PROFILE,
  lastName: DataClassEnum.SUBSCRIBER_PROFILE,
  email: DataClassEnum.SUBSCRIBER_PROFILE,
  phone: DataClassEnum.SUBSCRIBER_PROFILE,
  avatar: DataClassEnum.SUBSCRIBER_PROFILE,
  data: DataClassEnum.SUBSCRIBER_PROFILE,
  channels: DataClassEnum.SUBSCRIBER_CREDENTIALS,
};

/** A topic in `to`: its key and the subscriber IDs it excludes stay. */
const TOPIC_RECIPIENT: Record<keyof TopicPayloadDto, KeyRule> = {
  type: 'visible',
  topicKey: 'visible',
  exclude: 'visible',
};

/**
 * A trigger or broadcast body: payload, overrides and step controls follow Payloads, recipients their own rule; the
 * workflow, IDs, context and tenant stay. The Bridge URL isn't customer data Hide names, so it's hidden whole.
 */
const TRIGGER_BODY: Record<keyof TriggerEventRequestDto | keyof TriggerEventToAllRequestDto, KeyRule> = {
  name: 'visible',
  transactionId: 'visible',
  context: 'visible',
  tenant: 'visible',
  agentId: 'visible',
  payload: DataClassEnum.PAYLOAD,
  overrides: DataClassEnum.PAYLOAD,
  controls: DataClassEnum.PAYLOAD,
  to: redactTriggerRecipients,
  actor: redactTriggerRecipients,
  bridgeUrl: hideWhole,
};

/** A request body as a request log stores it: a trigger body, or a bulk trigger's `events`, each one a trigger body. */
const REQUEST_BODY: Record<keyof typeof TRIGGER_BODY | keyof BulkTriggerEventDto, KeyRule> = {
  ...TRIGGER_BODY,
  events: (events, policy) =>
    Array.isArray(events)
      ? keepIfUnchanged(
          events,
          events.map((event) => redactByKey(event, TRIGGER_BODY, policy))
        )
      : hideAtMode(events, 'all', policy),
};

/** The classes a trigger body holds; while none of them is hidden, nothing in the body is. */
const TRIGGER_BODY_CLASSES = [
  DataClassEnum.PAYLOAD,
  DataClassEnum.SUBSCRIBER_PROFILE,
  DataClassEnum.SUBSCRIBER_CREDENTIALS,
] as const;

/**
 * The engine applies a mode to a value only through a data class. Payloads take every mode, so a value is redacted as
 * a payload at the mode the rule chose. The engine's note is dropped: the field holding the JSON is what the
 * response's note lists.
 */
const AS_PAYLOAD = defineRedactor<{ value: RedactableValue }>({ value: { block: DataClassEnum.PAYLOAD } }, 'value');
const JSON_AS_PAYLOAD = defineRedactor<{ value: string }>(
  { value: { block: DataClassEnum.PAYLOAD, json: true } },
  'JSON value'
);

/**
 * The recipients of a trigger (`to`, `actor`): a subscriber ID or a topic stays; a subscriber's details follow
 * Subscriber details. A single recipient or a list of them. Returns the value itself when nothing was hidden.
 */
export function redactTriggerRecipients<V extends RedactableValue>(
  recipients: V,
  policy: RestrictedRedactionPolicy
): V {
  if (!Array.isArray(recipients)) {
    return redactRecipient(recipients, policy) as V;
  }

  return keepIfUnchanged(
    recipients,
    recipients.map((recipient) => redactRecipient(recipient, policy))
  ) as V;
}

/**
 * A stored trigger, bulk trigger, broadcast or Resend body, field by field (see `TRIGGER_BODY`). A key no rule covers,
 * or a body that isn't a JSON object, is hidden whole. Unchanged while neither Payloads nor Subscriber details hides
 * anything, since a trigger body holds nothing else Hide covers.
 */
export function redactTriggerRequestBody(body: string, policy: RestrictedRedactionPolicy): string {
  if (body === '' || TRIGGER_BODY_CLASSES.every((dataClass) => policy.modes[dataClass] === 'visible')) {
    return body;
  }

  const parsed = parseJson(body);
  if (!isJsonObject(parsed)) {
    return HIDDEN_VALUE;
  }

  const redacted = redactByKey(parsed, REQUEST_BODY, policy);

  return redacted === parsed ? body : JSON.stringify(redacted);
}

/** A JSON string hidden as a payload at `mode`; hidden whole when it doesn't parse. An empty string stays. */
export function hideJsonAtMode(json: string, mode: HideMode, policy: RestrictedRedactionPolicy): string {
  if (json === '') {
    return json;
  }

  return JSON_AS_PAYLOAD.redact({ value: json }, atPayloadMode(policy, mode)).value;
}

/** The value a JSON string holds, or undefined when it doesn't parse. */
export function parseJson(value: string): RedactableValue {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * A value hidden as a payload at `mode`: every value inside it, or with "Sensitive fields only" the keys matching the
 * word list. Keys and `null` stay. Returns the value itself when nothing was hidden.
 */
function hideAtMode(value: RedactableValue, mode: HideMode, policy: RestrictedRedactionPolicy): RedactableValue {
  return AS_PAYLOAD.redact({ value }, atPayloadMode(policy, mode)).value;
}

function redactRecipient(recipient: RedactableValue, policy: RestrictedRedactionPolicy): RedactableValue {
  // A recipient given as a string is a subscriber ID.
  if (typeof recipient === 'string') {
    return recipient;
  }

  return redactByKey(recipient, isTopicRecipient(recipient) ? TOPIC_RECIPIENT : SUBSCRIBER_RECIPIENT, policy);
}

function isTopicRecipient(recipient: RedactableValue): boolean {
  return isJsonObject(recipient) && recipient.type === TriggerRecipientsTypeEnum.TOPIC;
}

/** An object with each key redacted by its rule; a key without one, or a value that isn't an object, hidden whole. */
function redactByKey(
  value: RedactableValue,
  rules: Record<string, KeyRule>,
  policy: RestrictedRedactionPolicy
): RedactableValue {
  if (!isJsonObject(value)) {
    return hideAtMode(value, 'all', policy);
  }

  let changed = false;
  const entries = Object.entries(value).map(([key, field]) => {
    const redacted = applyKeyRule(Object.hasOwn(rules, key) ? rules[key] : hideWhole, field, policy);
    changed ||= redacted !== field;

    return [key, redacted];
  });

  return changed ? Object.fromEntries(entries) : value;
}

function applyKeyRule(rule: KeyRule, value: RedactableValue, policy: RestrictedRedactionPolicy): RedactableValue {
  if (rule === 'visible') {
    return value;
  }

  if (typeof rule === 'function') {
    return rule(value, policy);
  }

  return hideAtMode(value, policy.modes[rule], policy);
}

function atPayloadMode(policy: RestrictedRedactionPolicy, mode: HideMode): RestrictedRedactionPolicy {
  return { ...policy, modes: { ...policy.modes, [DataClassEnum.PAYLOAD]: mode } };
}

/** The list itself when no element changed, so the caller can tell nothing was hidden. */
function keepIfUnchanged(list: RedactableValue[], redacted: RedactableValue[]): RedactableValue[] {
  return redacted.every((element, index) => element === list[index]) ? list : redacted;
}

function isJsonObject(value: RedactableValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
