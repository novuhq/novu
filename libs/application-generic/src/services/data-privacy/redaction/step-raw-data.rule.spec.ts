import {
  createSensitiveFieldMatcher,
  DataClassEnum,
  FILTERED_VALUE,
  HIDDEN_VALUE,
  type HideMode,
  type RedactionNote,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  type DynamicDelayError,
  describeDynamicDelayError,
  describeDynamicDelayKeyNotFound,
} from '../../calculate-delay/dynamic-delay-errors';
import { buildNonObjectResponseLog } from '../../http-client/non-object-response-log';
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

describe('stepRawData with "Sensitive fields only", for a log that holds a value away from its name', () => {
  const sensitiveOnly = (...words: string[]) => restrictedPolicy({ [DataClassEnum.STEP_DATA]: 'sensitive' }, words);

  /** What a caller sees of a log, and the paths its note lists. */
  function read(log: object, policy: RestrictedRedactionPolicy) {
    const { raw, redaction } = redacted(JSON.stringify(log), policy);

    return { log: JSON.parse(raw as string), hidden: redaction?.hidden ?? [] };
  }

  describe('the URL of a non-object response', () => {
    const URL = 'https://acme.test/orders?token=abc&user%5Btoken%5D=abc&page=2';
    const HIDDEN_URL = `https://acme.test/orders?token=${H}&user%5Btoken%5D=${H}&page=2`;

    it('hides the matching query values in both fields', () => {
      expect(read(buildNonObjectResponseLog(URL, 'array'), sensitiveOnly('token'))).toEqual({
        log: buildNonObjectResponseLog(HIDDEN_URL, 'array'),
        hidden: ['raw.message', 'raw.url'],
      });
    });

    it('hides a value Filter stored as [filtered], and finds a URL that holds quotes', () => {
      const filtered = `https://acme.test/?q="a" returned&token=${FILTERED_VALUE}`;

      expect(read(buildNonObjectResponseLog(filtered, 'string'), sensitiveOnly('token')).log).toEqual(
        buildNonObjectResponseLog(`https://acme.test/?q="a" returned&token=${H}`, 'string')
      );
    });

    it('lists only the field it changed, when Filter stored the URL whole as [filtered]', () => {
      const log = { ...buildNonObjectResponseLog(URL, 'array'), url: FILTERED_VALUE };

      expect(read(log, sensitiveOnly('token'))).toEqual({
        log: { ...buildNonObjectResponseLog(HIDDEN_URL, 'array'), url: FILTERED_VALUE },
        hidden: ['raw.message'],
      });
    });

    it('hides the value in the URL when Filter stored the message whole as [filtered]', () => {
      const log = { ...buildNonObjectResponseLog(URL, 'array'), message: FILTERED_VALUE };

      expect(read(log, sensitiveOnly('token'))).toEqual({ log: { ...log, url: HIDDEN_URL }, hidden: ['raw.url'] });
    });

    it('hides a field whole when a word matches its own key', () => {
      const log = buildNonObjectResponseLog(URL, 'array');

      expect(read(log, sensitiveOnly('token', 'url'))).toEqual({
        log: { ...buildNonObjectResponseLog(HIDDEN_URL, 'array'), url: H },
        hidden: ['raw.message', 'raw.url'],
      });
      expect(read(log, sensitiveOnly('message')).log).toEqual({ ...log, message: H });
    });
  });

  describe('the excerpt of an invalid body', () => {
    const LOG = {
      error: 'Invalid raw JSON body: Colon expected at position 32',
      hint: 'The body is parsed as JSON after Liquid variables are rendered.',
      bodyExcerpt: '{"otp":"4821","order":{"sku" }}',
    };

    it('hides the excerpt whatever the words, and shows the error and the hint', () => {
      for (const words of [['otp'], ['unrelated']]) {
        expect(read(LOG, sensitiveOnly(...words))).toEqual({
          log: { ...LOG, bodyExcerpt: H },
          hidden: ['raw.bodyExcerpt'],
        });
      }
    });

    it('leaves the log of a run whose excerpt was never stored as it is', () => {
      const { bodyExcerpt: _bodyExcerpt, ...log } = LOG;

      expect(read(log, sensitiveOnly('otp'))).toEqual({ log, hidden: [] });
    });
  });

  describe('the value in a dynamic delay error', () => {
    const errors: Array<[DynamicDelayError, unknown, string]> = [
      [
        'invalidFormat',
        { note: "it's 4821" },
        `Dynamic delay value '${H}' is not a valid format. Expected ISO-8601 timestamp or duration object { amount: number, unit: string }`,
      ],
      ['pastDate', '2020-01-01T00:00:00.000Z', `Dynamic delay timestamp '${H}' must be a future date`],
      ['invalidAmount', { amount: '4821', unit: 'minutes' }, `Invalid amount '${H}' in dynamic delay`],
      ['invalidUnit', { amount: 5, unit: '4821' }, `Invalid time unit '${H}' in dynamic delay`],
    ];

    for (const [name, value, hiddenError] of errors) {
      it(`hides the quoted value of ${name} whatever the key is called, and keeps the sentence`, () => {
        const error = describeDynamicDelayError(name, { value, dynamicKey: 'payload.wait' });

        expect(read({ error }, sensitiveOnly('unrelated'))).toEqual({
          log: { error: hiddenError },
          hidden: ['raw.error'],
        });
      });
    }

    it('hides a key that was rendered to its value, in the logs stored before', () => {
      expect(read({ error: "Dynamic delay key 'tok_4821' not found in payload" }, sensitiveOnly('unrelated'))).toEqual({
        log: { error: `Dynamic delay key '${H}' not found in payload` },
        hidden: ['raw.error'],
      });
    });

    it("shows the errors that quote no value, and another step's error", () => {
      for (const error of [
        "Dynamic delay key 'payload.wait' not found in payload",
        describeDynamicDelayKeyNotFound('tok_4821'),
        'delay must be in the future',
        "Provider error: Invalid amount '12'",
      ]) {
        expect(read({ error }, sensitiveOnly('otp'))).toEqual({ log: { error }, hidden: [] });
      }
    });
  });

  describe("the values of an older workflow's step conditions", () => {
    const condition = (field: string, actual: unknown) => ({
      filter: 'Payload',
      field,
      expected: '1234',
      actual,
      operator: 'EQUAL',
      passed: false,
    });
    const CONDITIONS = [condition('otp', '4821'), condition('user.token.id', { id: 7 }), condition('plan', 'pro')];
    const HIDDEN_CONDITIONS = [condition('otp', H), condition('user.token.id', H), condition('plan', 'pro')];

    it('hides the value of each condition whose field matches, in every place they are stored', () => {
      const policy = sensitiveOnly('otp', 'token');

      expect(read({ conditions: CONDITIONS }, policy)).toEqual({
        log: { conditions: HIDDEN_CONDITIONS },
        hidden: ['raw.conditions.0.actual', 'raw.conditions.1.actual'],
      });
      expect(read({ passed: true, conditions: CONDITIONS }, policy).log).toEqual({
        passed: true,
        conditions: HIDDEN_CONDITIONS,
      });
      expect(read({ filter: { conditions: CONDITIONS, passed: false } }, policy)).toEqual({
        log: { filter: { conditions: HIDDEN_CONDITIONS, passed: false } },
        hidden: ['raw.filter.conditions.0.actual', 'raw.filter.conditions.1.actual'],
      });
    });

    it('hides the value when a word matches the key that names the field too', () => {
      expect(read({ conditions: [condition('otp', '4821')] }, sensitiveOnly('otp', 'field')).log).toEqual({
        conditions: [{ ...condition(H, H) }],
      });
    });

    it("shows a newer workflow's conditions, whose values are stored by name", () => {
      const log = {
        passed: true,
        conditions: { '==': [{ var: 'payload.otp' }, '1234'] },
        evaluatedValues: { 'payload.otp': '4821', 'payload.plan': 'pro' },
      };

      expect(read(log, sensitiveOnly('otp')).log).toEqual({
        ...log,
        evaluatedValues: { 'payload.otp': H, 'payload.plan': 'pro' },
      });
    });
  });

  it('hides these logs whole when a word matches the field that holds them, and in every other combination', () => {
    const logs = [
      buildNonObjectResponseLog('https://acme.test/?token=abc', 'array'),
      { error: 'Invalid raw JSON body: Colon expected', hint: 'A hint', bodyExcerpt: '{"otp" }' },
      { error: "Invalid amount '4821' in dynamic delay" },
      { conditions: [{ field: 'otp', actual: '4821' }] },
    ];
    const policies = [
      sensitiveOnly('raw'),
      restrictedPolicy({ [DataClassEnum.STEP_DATA]: 'all' }, ['otp']),
      restrictedPolicy({ [DataClassEnum.STEP_DATA]: 'sensitive', [DataClassEnum.MESSAGE_CONTENT]: 'all' }, ['otp']),
      restrictedPolicy({ [DataClassEnum.STEP_DATA]: 'sensitive', [DataClassEnum.SUBSCRIBER_PROFILE]: 'all' }, ['otp']),
    ];

    for (const log of logs) {
      for (const policy of policies) {
        const result = redacted(JSON.stringify(log), policy);

        expect(result.redaction).toEqual({ hidden: [], wholeBlocks: ['raw'], filtered: [] });
        expect(result.raw).not.toMatch(/4821|abc|Colon|otp" /);
      }
      expect(redacted(JSON.stringify(log), restrictedPolicy({ [DataClassEnum.CONTEXT_DATA]: 'all' })).raw).toBe(
        JSON.stringify(log)
      );
    }
  });

  it('returns a log with nothing to hide exactly as it was stored', () => {
    const raw = '{ "url": "https://acme.test/?page=2",  "statusCode": 200, "error": "Not found" }';

    expect(redacted(raw, sensitiveOnly('token'))).toEqual({ raw });
  });
});
