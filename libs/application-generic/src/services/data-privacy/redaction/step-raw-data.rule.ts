import { DataClassEnum } from '@novu/shared';
import type { RestrictedRedactionPolicy } from './redaction-policy';
import { type FieldRule, when } from './redactor';

type StepRawData = string | null | undefined;

const shows = (dataClass: DataClassEnum) => (_raw: StepRawData, _parent: unknown, policy: RestrictedRedactionPolicy) =>
  policy.modes[dataClass] === 'visible';

/**
 * A step's raw data: the string of JSON the worker saves with a step's events, such as the message it sent (an SMS's
 * `to` and text), a push device token, or the provider's response or error, which can quote the address. Its keys
 * don't say which of these a value is, so it's one hidden block while Subscriber details or Message content is
 * hidden, and follows Payloads otherwise.
 */
export const stepRawData: FieldRule<StepRawData, unknown> = when(
  shows(DataClassEnum.SUBSCRIBER_PROFILE),
  when(
    shows(DataClassEnum.MESSAGE_CONTENT),
    { block: DataClassEnum.STEP_DATA, json: true },
    { block: DataClassEnum.MESSAGE_CONTENT, json: true }
  ),
  { block: DataClassEnum.SUBSCRIBER_PROFILE, json: true }
);
