import {
  arrayOf,
  custom,
  defineRedactor,
  jsonOf,
  listOf,
  type RedactableValue,
  RequestLogSourceEnum,
  type RestrictedRedactionPolicy,
  redactorOf,
  when,
} from '@novu/application-generic';
import { DataClassEnum, HIDDEN_VALUE, type HideMode } from '@novu/shared';
import type { TriggerEventResponseDto } from '../../events/dtos/trigger-event-response.dto';
import { showsTriggerBody, TriggerRequestBodyRedactor } from '../shared/trigger-request.redaction';
import { GetRequestsResponseDto, RequestLogResponseDto } from './get-requests.response.dto';

/** The keys of the trigger's own response. */
const TRIGGER_RESPONSE_KEYS = new Set(['acknowledged', 'status', 'error', 'transactionId', 'activityFeedLink']);

const hidesSubscriberDetails = (_value: unknown, _parent: unknown, policy: RestrictedRedactionPolicy) =>
  policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] !== 'visible';

/** An error may quote a subscriber's details or a payload. */
const ERROR_RULE = when<RedactableValue, unknown>(
  hidesSubscriberDetails,
  { block: DataClassEnum.SUBSCRIBER_PROFILE },
  { block: DataClassEnum.PAYLOAD }
);

/** An error body, or any body that isn't the trigger's own response. */
const ErrorBodyRedactor = jsonOf(redactorOf(ERROR_RULE, 'ErrorBody'));

/** One event's response: its outcome stays, and the errors of an event that failed follow an error body's rule. */
const TriggerEventResponseRedactor = defineRedactor<
  Pick<TriggerEventResponseDto, 'acknowledged' | 'status' | 'error' | 'transactionId' | 'activityFeedLink'>
>(
  {
    acknowledged: 'visible',
    status: 'visible',
    error: redactorOf(ERROR_RULE, 'TriggerEventErrors'),
    transactionId: 'visible',
    activityFeedLink: 'visible',
  },
  'TriggerEventResponse'
);

/** The trigger's own response inside the `{ data }` the API answers with: one event's, or a bulk trigger's list. */
const TriggerResponseBodyRedactor = jsonOf(
  defineRedactor<{ data: RedactableValue }>(
    {
      data: when(
        (data: RedactableValue) => Array.isArray(data),
        arrayOf<RedactableValue>(TriggerEventResponseRedactor),
        TriggerEventResponseRedactor
      ),
    },
    'TriggerResponseBody'
  )
);

/**
 * A request log, field-aware: a trigger body by its fields (see `TriggerRequestBodyRedactor`), untouched while the
 * caller sees everything a trigger body holds. What a log can't tell apart, an error body, a failed event's errors in
 * the trigger's response or a query value, may quote a subscriber's details or a payload: every value hides while
 * Subscriber details is checked, otherwise it follows Payloads (all of it, the keys that match the word list, or
 * none); the rest of the trigger's response stays. An inbound mail's metadata (addresses and subject)
 * hides whole while Subscriber details or Message content is checked. Path, URL pattern, method, status and timing
 * stay.
 */
export const RequestLogResponseDtoRedactor = defineRedactor<RequestLogResponseDto>(
  {
    id: 'visible',
    createdAt: 'visible',
    url: custom(redactUrlQuery),
    urlPattern: 'visible',
    method: 'visible',
    statusCode: 'visible',
    path: 'visible',
    hostname: 'visible',
    transactionId: 'visible',
    apiKeyLast4: 'visible',
    ip: 'visible',
    userAgent: 'visible',
    requestBody: when(
      (_body, log) => log.source === RequestLogSourceEnum.INBOUND_EMAIL,
      when<string, RequestLogResponseDto>(
        hidesSubscriberDetails,
        { block: DataClassEnum.SUBSCRIBER_PROFILE, json: true },
        { block: DataClassEnum.MESSAGE_CONTENT, json: true }
      ),
      when((_body, _log, policy) => showsTriggerBody(policy), 'visible', TriggerRequestBodyRedactor)
    ),
    responseBody: when(
      (body) => isTriggerResponseBody(parseJson(body)),
      TriggerResponseBodyRedactor,
      ErrorBodyRedactor
    ),
    userId: 'visible',
    organizationId: 'visible',
    environmentId: 'visible',
    authType: 'visible',
    durationMs: 'visible',
    source: 'visible',
  },
  'RequestLogResponseDto'
);

export const GetRequestsResponseDtoRedactor = defineRedactor<GetRequestsResponseDto>(
  {
    data: listOf(RequestLogResponseDtoRedactor),
    total: 'visible',
    pageSize: 'visible',
    page: 'visible',
  },
  'GetRequestsResponseDto'
);

/**
 * How Hide treats a query value, which may quote a subscriber's details or a payload: every value while Subscriber
 * details is checked or payloads are "All fields", the keys that match the word list with "Sensitive fields only",
 * nothing otherwise. An error body follows the same rule through `responseBody`'s.
 */
function getUnclassifiedMode(policy: RestrictedRedactionPolicy): HideMode {
  const payloadMode = policy.modes[DataClassEnum.PAYLOAD];

  if (policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] !== 'visible') {
    return 'all';
  }

  return payloadMode === 'visible' || payloadMode === 'sensitive' ? payloadMode : 'all';
}

/**
 * A trigger's response as its request log stores it: inside the `{ data }` the API answers with, one response, or a
 * bulk trigger's list of them.
 */
function isTriggerResponseBody(body: RedactableValue): boolean {
  if (!isObject(body) || Object.keys(body).join() !== 'data') {
    return false;
  }

  const { data } = body;

  return Array.isArray(data) ? data.every(isTriggerEventResponse) : isTriggerEventResponse(data);
}

function isTriggerEventResponse(response: RedactableValue): boolean {
  return (
    isObject(response) &&
    typeof response.acknowledged === 'boolean' &&
    typeof response.status === 'string' &&
    Object.keys(response).every((key) => TRIGGER_RESPONSE_KEYS.has(key))
  );
}

function isObject(value: RedactableValue): value is Record<string, RedactableValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value a JSON string holds, or undefined when it doesn't parse. */
function parseJson(value: string): RedactableValue {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/**
 * Each query value of the URL, or with "Sensitive fields only" each whose name matches the word list. A parameter
 * without `=` may itself be a value, so it's hidden whole by the same rule.
 */
function redactUrlQuery(url: string, policy: RestrictedRedactionPolicy): string {
  const mode = getUnclassifiedMode(policy);
  const queryStart = url.indexOf('?');

  if (mode === 'visible' || queryStart < 0) {
    return url;
  }

  const parameters = url
    .slice(queryStart + 1)
    .split('&')
    .map((parameter) => {
      const [name, value] = splitOnce(parameter, '=');
      const hides = mode === 'all' || policy.matcher.match(decodeQueryName(name)) !== undefined;

      if (!hides || parameter === '' || value === '') {
        return parameter;
      }

      return value === undefined ? HIDDEN_VALUE : `${name}=${HIDDEN_VALUE}`;
    });

  return `${url.slice(0, queryStart + 1)}${parameters.join('&')}`;
}

/** `email=a=b` → `['email', 'a=b']`; `flag` → `['flag', undefined]`. */
function splitOnce(parameter: string, separator: string): [string, string | undefined] {
  const index = parameter.indexOf(separator);

  return index < 0 ? [parameter, undefined] : [parameter.slice(0, index), parameter.slice(index + 1)];
}

function decodeQueryName(name: string): string {
  try {
    return decodeURIComponent(name.replaceAll('+', ' '));
  } catch {
    return name;
  }
}
