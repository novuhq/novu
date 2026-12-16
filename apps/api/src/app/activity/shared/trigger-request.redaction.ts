import {
  arrayOf,
  custom,
  defineRedactor,
  type FieldRules,
  jsonOf,
  type RestrictedRedactionPolicy,
  TriggerRecipientsRedactor,
} from '@novu/application-generic';
import { DataClassEnum, HIDDEN_VALUE } from '@novu/shared';
import type { BulkTriggerEventDto, TriggerEventRequestDto, TriggerEventToAllRequestDto } from '../../events/dtos';

/**
 * Hide's rules for a trigger request as a request log stores it: a JSON string no response DTO describes. The tables
 * name every field of the request DTOs they cover, so a new field fails the build until it gets a rule; a key no rule
 * covers is hidden whole.
 */

type TriggerBody = TriggerEventRequestDto & TriggerEventToAllRequestDto;

/**
 * A trigger or broadcast body: payload, overrides and step controls follow Payloads, recipients their own rule; the
 * workflow, IDs, context and tenant stay. No Hide option names the Bridge URL, so, like a key no rule covers, it's
 * hidden whenever the body is.
 */
const TRIGGER_BODY_RULES: FieldRules<TriggerBody> = {
  name: 'visible',
  transactionId: 'visible',
  context: 'visible',
  tenant: 'visible',
  agentId: 'visible',
  payload: { block: DataClassEnum.PAYLOAD },
  overrides: { block: DataClassEnum.PAYLOAD },
  controls: { block: DataClassEnum.PAYLOAD },
  to: TriggerRecipientsRedactor,
  actor: TriggerRecipientsRedactor,
  bridgeUrl: custom(() => HIDDEN_VALUE),
};

const TriggerBodyRedactor = defineRedactor<TriggerBody>(TRIGGER_BODY_RULES, 'TriggerEventRequestDto');

/** A request body as a request log stores it: a trigger body, or a bulk trigger's `events`, each one a trigger body. */
const RequestBodyRedactor = defineRedactor<TriggerBody & Pick<BulkTriggerEventDto, 'events'>>(
  { ...TRIGGER_BODY_RULES, events: arrayOf(TriggerBodyRedactor) },
  'TriggerRequestBody'
);

/**
 * A stored trigger, bulk trigger, broadcast or Resend body, field by field. A body that doesn't parse, or isn't a JSON
 * object, is hidden whole; an empty one stays.
 */
export const TriggerRequestBodyRedactor = jsonOf(RequestBodyRedactor);

/** The classes a trigger body holds. */
const TRIGGER_BODY_CLASSES = [
  DataClassEnum.PAYLOAD,
  DataClassEnum.SUBSCRIBER_PROFILE,
  DataClassEnum.SUBSCRIBER_CREDENTIALS,
] as const;

/** Whether the caller sees every class a trigger body holds, so nothing in it, not even a key no rule covers, hides. */
export function showsTriggerBody(policy: RestrictedRedactionPolicy): boolean {
  return TRIGGER_BODY_CLASSES.every((dataClass) => policy.modes[dataClass] === 'visible');
}
