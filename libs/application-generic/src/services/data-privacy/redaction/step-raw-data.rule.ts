import { DataClassEnum, FILTERED_VALUE, HIDDEN_VALUE, type SensitiveFieldMatcher } from '@novu/shared';
import { replaceDynamicDelayValue } from '../../calculate-delay/dynamic-delay-errors';
import { replaceUrlInMessage } from '../../http-client/non-object-response-log';
import { isSensitiveCondition } from '../sensitive-condition';
import type { RestrictedRedactionPolicy } from './redaction-policy';
import { type FieldRule, type QuotedValue, type RedactableValue, when } from './redactor';
import { hideQueryValues } from './url-query';

type StepRawData = string | null | undefined;

const shows = (dataClass: DataClassEnum) => (_raw: StepRawData, _parent: unknown, policy: RestrictedRedactionPolicy) =>
  policy.modes[dataClass] === 'visible';

/**
 * A step's raw data: the string of JSON the worker saves with a step's events, such as the message it sent (an SMS's
 * `to` and text), a push device token, or the provider's response or error, which can quote the address. Its keys
 * don't say which of these a value is, so it's one hidden block while Subscriber details or Message content is
 * hidden, and follows Payloads otherwise. With "Sensitive fields only", the values Novu itself writes away from their
 * name (`findQuotedValues`) hide too.
 */
export const stepRawData: FieldRule<StepRawData, unknown> = when(
  shows(DataClassEnum.SUBSCRIBER_PROFILE),
  when(
    shows(DataClassEnum.MESSAGE_CONTENT),
    { block: DataClassEnum.STEP_DATA, json: true, findQuotedValues },
    { block: DataClassEnum.MESSAGE_CONTENT, json: true }
  ),
  { block: DataClassEnum.SUBSCRIBER_PROFILE, json: true }
);

type StepLog = Record<string, RedactableValue>;

/**
 * The values a step log holds in a sentence or away from the field's name, for the few logs in which Novu writes one.
 * Text inside a customer's own values or a provider's response is never searched.
 */
function findQuotedValues(log: RedactableValue, matcher: SensitiveFieldMatcher): QuotedValue[] {
  if (!isObject(log)) {
    return [];
  }

  return [
    ...findInNonObjectResponse(log, matcher),
    ...findInInvalidBody(log),
    ...findInDynamicDelayError(log),
    ...findInConditions(log.conditions, ['conditions'], matcher),
    ...(isObject(log.filter) ? findInConditions(log.filter.conditions, ['filter', 'conditions'], matcher) : []),
  ];
}

/** An HTTP step's `NonObjectResponseLog`: the matching query values of the URL, in both fields that hold it. */
function findInNonObjectResponse(
  { message, url, receivedType }: StepLog,
  matcher: SensitiveFieldMatcher
): QuotedValue[] {
  if (typeof message !== 'string' || typeof url !== 'string' || typeof receivedType !== 'string') {
    return [];
  }

  const hideUrl = (value: string) => hideQueryValues(value, (name) => matcher.match(name) !== undefined);
  // With `message` in its word list, Filter stored the message whole, and the URL beside it can still hold a value.
  const hiddenMessage = message === FILTERED_VALUE ? message : replaceUrlInMessage(message, hideUrl);

  if (hiddenMessage === undefined) {
    return [];
  }

  const hiddenUrl = hideUrl(url);

  return [
    ...(hiddenMessage === message ? [] : [{ path: ['message'], hidden: hiddenMessage }]),
    ...(hiddenUrl === url ? [] : [{ path: ['url'], hidden: hiddenUrl }]),
  ];
}

/** An HTTP step's `InvalidJsonBodyDetail`: the excerpt is cut from a body no key can be read in, so all of it. */
function findInInvalidBody({ error, hint, bodyExcerpt }: StepLog): QuotedValue[] {
  const isInvalidBody = [error, hint, bodyExcerpt].every((field) => typeof field === 'string');

  return isInvalidBody ? [{ path: ['bodyExcerpt'], hidden: HIDDEN_VALUE }] : [];
}

/** A dynamic delay's error: the value it quotes whatever the key is called, since the log doesn't name the key. */
function findInDynamicDelayError({ error }: StepLog): QuotedValue[] {
  const hidden = typeof error === 'string' ? replaceDynamicDelayValue(error, HIDDEN_VALUE) : undefined;

  return hidden === undefined ? [] : [{ path: ['error'], hidden }];
}

/** An older workflow's step conditions: the value of each one that names a sensitive field. */
function findInConditions(conditions: RedactableValue, path: string[], matcher: SensitiveFieldMatcher): QuotedValue[] {
  if (!Array.isArray(conditions)) {
    return [];
  }

  return conditions.flatMap((condition: RedactableValue, index) =>
    isObject(condition) && condition.actual !== null && isSensitiveCondition(condition, matcher)
      ? [{ path: [...path, index, 'actual'], hidden: HIDDEN_VALUE }]
      : []
  );
}

function isObject(value: RedactableValue): value is StepLog {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
