import {
  createSensitiveFieldMatcher,
  DataClassEnum,
  HIDDEN_VALUE,
  type HideMode,
  type RedactionNote,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import type { RestrictedRedactionPolicy } from './redaction-policy';
import { defineRedactor } from './redactor';
import { stepRawData } from './step-raw-data.rule';

const H = HIDDEN_VALUE;

function restrictedPolicy(
  modes: Partial<Record<DataClassEnum, HideMode>>,
  words: string[] = []
): RestrictedRedactionPolicy {
  const visible = Object.fromEntries(Object.values(DataClassEnum).map((dataClass) => [dataClass, 'visible']));

  return {
    restricted: true,
    modes: { ...visible, ...modes } as Record<DataClassEnum, HideMode>,
    matcher: createSensitiveFieldMatcher(words),
    ownSubscriberIds: [],
  };
}

type ExecutionDetailDto = { raw?: string | null; redaction?: RedactionNote };

const ExecutionDetailRedactor = defineRedactor<ExecutionDetailDto>({ raw: stepRawData }, 'ExecutionDetail');

// What the worker saves for an SMS step: the message it created, and a push send with its device token.
const SMS_RAW = JSON.stringify({ to: '+14155550123', content: 'Your code is 4821' });
const PUSH_RAW = JSON.stringify({ providerId: 'fcm', result: { id: 'msg-1' }, deviceToken: 'token-a' });

function redacted(raw: string | null, policy: RestrictedRedactionPolicy) {
  return ExecutionDetailRedactor.redact({ raw }, policy);
}

describe('stepRawData', () => {
  it('hides every value as one block while Subscriber details is hidden, though Payloads shows', () => {
    const policy = restrictedPolicy({ [DataClassEnum.SUBSCRIBER_PROFILE]: 'all' });

    expect(JSON.parse(redacted(PUSH_RAW, policy).raw as string)).toEqual({
      providerId: H,
      result: { id: H },
      deviceToken: H,
    });
    expect(redacted(SMS_RAW, policy).redaction).toEqual({ hidden: [], wholeBlocks: ['raw'], filtered: [] });
  });

  it('hides every value as one block while Message content is hidden, though Payloads shows', () => {
    const policy = restrictedPolicy({ [DataClassEnum.MESSAGE_CONTENT]: 'all' });

    expect(JSON.parse(redacted(SMS_RAW, policy).raw as string)).toEqual({ to: H, content: H });
  });

  it('follows Payloads while Subscriber details and Message content show, sensitive fields only included', () => {
    const sensitiveOnly = restrictedPolicy({ [DataClassEnum.STEP_DATA]: 'sensitive' }, ['token']);

    expect(JSON.parse(redacted(PUSH_RAW, sensitiveOnly).raw as string)).toEqual({
      providerId: 'fcm',
      result: { id: 'msg-1' },
      deviceToken: H,
    });
    expect(redacted(SMS_RAW, restrictedPolicy({ [DataClassEnum.CONTEXT_DATA]: 'all' })).raw).toBe(SMS_RAW);
  });

  it('hides raw data that holds no JSON whole, and leaves an empty one as it is', () => {
    const policy = restrictedPolicy({ [DataClassEnum.SUBSCRIBER_PROFILE]: 'all' });

    expect(redacted('Invalid To +14155550123', policy).raw).toBe(H);
    expect(redacted(null, policy).raw).toBeNull();
  });
});
