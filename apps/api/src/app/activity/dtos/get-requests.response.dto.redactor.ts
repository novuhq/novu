import {
  custom,
  defineRedactor,
  listOf,
  type RedactableValue,
  RequestLogSourceEnum,
  type RestrictedRedactionPolicy,
  when,
} from '@novu/application-generic';
import { DataClassEnum, HIDDEN_VALUE, type HideMode } from '@novu/shared';
import { hideJsonAtMode, parseJson, redactTriggerRequestBody } from '../shared/trigger-request.redaction';
import { GetRequestsResponseDto, RequestLogResponseDto } from './get-requests.response.dto';

/** What an inbound mail's metadata holds: the sender's and recipients' addresses, and the subject. */
const INBOUND_MAIL_CLASSES = [DataClassEnum.SUBSCRIBER_PROFILE, DataClassEnum.MESSAGE_CONTENT] as const;

/** The keys of the trigger's own response, which stays visible. */
const TRIGGER_RESPONSE_KEYS = new Set(['acknowledged', 'status', 'error', 'transactionId', 'activityFeedLink']);

/**
 * A request log, field-aware: a trigger body by its fields (see `redactTriggerRequestBody`); an error body and the
 * URL's query values by the rule for what a log can't tell apart (see `getUnclassifiedMode`). Path, URL pattern,
 * method, status and timing stay.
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
      custom(redactInboundMailMetadata),
      custom(redactTriggerRequestBody)
    ),
    responseBody: custom(redactResponseBody),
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
 * How Hide treats what a request log can't tell apart, an error body or a query value, which may quote a subscriber's
 * details or a payload: every value while Subscriber details is checked or payloads are "All fields", the keys that
 * match the word list with "Sensitive fields only", nothing otherwise.
 */
function getUnclassifiedMode(policy: RestrictedRedactionPolicy): HideMode {
  const payloadMode = policy.modes[DataClassEnum.PAYLOAD];

  if (policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] !== 'visible') {
    return 'all';
  }

  return payloadMode === 'visible' || payloadMode === 'sensitive' ? payloadMode : 'all';
}

/** The trigger's own response, one or a bulk trigger's list, stays; any other body is an error's. */
function redactResponseBody(body: string, policy: RestrictedRedactionPolicy): string {
  const parsed = parseJson(body);
  const isTriggerResponse = Array.isArray(parsed)
    ? parsed.every(isTriggerEventResponse)
    : isTriggerEventResponse(parsed);

  return isTriggerResponse ? body : hideJsonAtMode(body, getUnclassifiedMode(policy), policy);
}

function isTriggerEventResponse(value: RedactableValue): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const response = value as Record<string, RedactableValue>;

  return (
    typeof response.acknowledged === 'boolean' &&
    typeof response.status === 'string' &&
    Object.keys(response).every((key) => TRIGGER_RESPONSE_KEYS.has(key))
  );
}

/** Each query value of the URL, or with "Sensitive fields only" each whose name matches the word list. */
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

      return value && hides ? `${name}=${HIDDEN_VALUE}` : parameter;
    });

  return `${url.slice(0, queryStart + 1)}${parameters.join('&')}`;
}

/** An inbound mail's metadata is hidden whole while Subscriber details or Message content is checked. */
function redactInboundMailMetadata(metadata: string, policy: RestrictedRedactionPolicy): string {
  const hides = INBOUND_MAIL_CLASSES.some((dataClass) => policy.modes[dataClass] !== 'visible');

  return hides ? hideJsonAtMode(metadata, 'all', policy) : metadata;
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
