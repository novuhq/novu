import {
  createSensitiveFieldMatcher,
  DataClassEnum,
  HIDDEN_VALUE,
  type HideMode,
  type RedactionNote,
} from '@novu/shared';
import { Exclude, instanceToPlain } from 'class-transformer';
import { describe, expect, it, vi } from 'vitest';
import { type RestrictedRedactionPolicy, UNRESTRICTED_POLICY } from './redaction-policy';
import {
  arrayOf,
  custom,
  defineRedactor,
  exceptOwnSubscriber,
  jsonOf,
  listOf,
  pageOf,
  type RedactableValue,
  redactorOf,
  when,
} from './redactor';

const H = HIDDEN_VALUE;

function restrictedPolicy(
  modes: Partial<Record<DataClassEnum, HideMode>>,
  words: string[] = ['otp', 'secret']
): RestrictedRedactionPolicy {
  const visible = Object.fromEntries(Object.values(DataClassEnum).map((dataClass) => [dataClass, 'visible']));

  return {
    restricted: true,
    modes: { ...visible, ...modes } as Record<DataClassEnum, HideMode>,
    matcher: createSensitiveFieldMatcher(words),
    ownSubscriberIds: [],
  };
}

const HIDE_ALL = restrictedPolicy({
  [DataClassEnum.PAYLOAD]: 'all',
  [DataClassEnum.STEP_DATA]: 'all',
  [DataClassEnum.SUBSCRIBER_PROFILE]: 'all',
  [DataClassEnum.SUBSCRIBER_CREDENTIALS]: 'all',
  [DataClassEnum.MESSAGE_CONTENT]: 'all',
});
const SENSITIVE_ONLY = restrictedPolicy({
  [DataClassEnum.PAYLOAD]: 'sensitive',
  [DataClassEnum.STEP_DATA]: 'sensitive',
});

class ProfileDto {
  subscriberId: string;
  email?: string | null;
  data?: Record<string, unknown> | null;
}

class ActivityDto {
  _id: string;
  subject: string;
  payload: Record<string, unknown>;
  subscriber?: ProfileDto | null;
  raw?: string;
  redaction?: RedactionNote;
}

const ProfileRedactor = defineRedactor<ProfileDto>(
  {
    subscriberId: 'visible',
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
  },
  'ProfileDto'
);

const ActivityRedactor = defineRedactor<ActivityDto>(
  {
    _id: 'visible',
    subject: DataClassEnum.MESSAGE_CONTENT,
    payload: { block: DataClassEnum.PAYLOAD },
    subscriber: ProfileRedactor,
    raw: { block: DataClassEnum.STEP_DATA, json: true },
  },
  'ActivityDto'
);

function activity(fields: Partial<ActivityDto> = {}): ActivityDto {
  return Object.assign(new ActivityDto(), {
    _id: 'a1',
    subject: 'Your code',
    payload: { otp: '1234', amount: 12, paid: true, note: null, items: [{ name: 'Mug' }] },
    subscriber: Object.assign(new ProfileDto(), {
      subscriberId: 'sub-1',
      email: 'jane@acme.com',
      data: { plan: 'pro' },
    }),
    raw: JSON.stringify({ secret: 's3', step: { otp: '9' }, region: 'eu' }),
    ...fields,
  });
}

describe('defineRedactor', () => {
  it('hides each value whose class is hidden, keeps every key and lists what it hid', () => {
    const redacted = ActivityRedactor.redact(activity(), HIDE_ALL);

    expect(redacted).toEqual({
      _id: 'a1',
      subject: H,
      payload: { otp: H, amount: H, paid: H, note: null, items: [{ name: H }] },
      subscriber: { subscriberId: 'sub-1', email: H, data: { plan: H } },
      raw: JSON.stringify({ secret: H, step: { otp: H }, region: H }),
      redaction: {
        hidden: ['subject', 'subscriber.email'],
        wholeBlocks: ['payload', 'subscriber.data', 'raw'],
        filtered: [],
      },
    });
  });

  it('shows what the policy leaves visible', () => {
    const policy = restrictedPolicy({ [DataClassEnum.SUBSCRIBER_PROFILE]: 'all' });

    const redacted = ActivityRedactor.redact(activity(), policy);

    expect(redacted.subject).toBe('Your code');
    expect(redacted.payload).toEqual(activity().payload);
    expect(redacted.subscriber?.email).toBe(H);
    expect(redacted.redaction).toEqual({
      hidden: ['subscriber.email'],
      wholeBlocks: ['subscriber.data'],
      filtered: [],
    });
  });

  it('returns the value itself for an unrestricted caller', () => {
    const value = activity();

    expect(ActivityRedactor.redact(value, UNRESTRICTED_POLICY)).toBe(value);
  });

  it('keeps null and undefined values, and their keys, without listing them', () => {
    const redacted = ActivityRedactor.redact(activity({ subscriber: null, raw: undefined }), HIDE_ALL);

    expect(redacted.subscriber).toBeNull();
    expect(Object.keys(redacted)).toContain('raw');
    expect(redacted.raw).toBeUndefined();
    expect(redacted.redaction?.wholeBlocks).toEqual(['payload']);
  });

  it('keeps the prototype, so serialization still applies the DTO decorators', () => {
    class SecretiveDto {
      subscriberId: string;
      email: string;
      @Exclude()
      internal: string;
    }
    const redactor = defineRedactor<SecretiveDto>({
      subscriberId: 'visible',
      email: DataClassEnum.SUBSCRIBER_PROFILE,
      internal: 'visible',
    });
    const value = Object.assign(new SecretiveDto(), { subscriberId: 's', email: 'e@x.co', internal: 'x' });

    const redacted = redactor.redact(value, HIDE_ALL);

    expect(redacted).toBeInstanceOf(SecretiveDto);
    expect(instanceToPlain(redacted)).toEqual({
      subscriberId: 's',
      email: H,
      redaction: { hidden: ['email'], wholeBlocks: [], filtered: [] },
    });
  });

  it('writes no note on an item where nothing was hidden', () => {
    const redacted = ProfileRedactor.redact({ subscriberId: 's', email: null, data: null }, HIDE_ALL);

    expect(redacted).toEqual({ subscriberId: 's', email: null, data: null });
  });

  it('never changes the value it was given', () => {
    const value = activity();
    const copy = structuredClone({ ...value, subscriber: { ...value.subscriber } });

    ActivityRedactor.redact(value, HIDE_ALL);

    expect({ ...value, subscriber: { ...value.subscriber } }).toEqual(copy);
  });

  it('hides a key it has no rule for, as a value or a whole block', () => {
    const value = Object.assign(activity(), { phone: '+1555', extra: { city: 'Paris' } });

    const redacted = ActivityRedactor.redact(value, restrictedPolicy({})) as ActivityDto & Record<string, unknown>;

    expect(redacted.phone).toBe(H);
    expect(redacted.extra).toEqual({ city: H });
    expect(redacted.redaction).toEqual({ hidden: ['phone'], wholeBlocks: ['extra'], filtered: [] });
  });

  it('applies the rules of the fields a response carries beyond its DTO', () => {
    const StoredProfileRedactor = defineRedactor<ProfileDto, { __v?: number; avatar?: string }>(
      {
        subscriberId: 'visible',
        email: DataClassEnum.SUBSCRIBER_PROFILE,
        data: { block: DataClassEnum.SUBSCRIBER_PROFILE },
        __v: 'visible',
        avatar: DataClassEnum.SUBSCRIBER_PROFILE,
      },
      'StoredProfile'
    );
    const stored = Object.assign(new ProfileDto(), { subscriberId: 'sub-1', __v: 2, avatar: 'https://cdn/jane.png' });

    expect(StoredProfileRedactor.redact(stored, HIDE_ALL)).toEqual({
      subscriberId: 'sub-1',
      __v: 2,
      avatar: H,
      redaction: { hidden: ['avatar'], wholeBlocks: [], filtered: [] },
    });
  });

  it('keeps the filtered part of the note the item came with', () => {
    const filtered = [{ path: 'payload.otp', word: 'otp' }];
    const value = activity({ redaction: { hidden: ['stale'], wholeBlocks: [], filtered } });

    const redacted = ActivityRedactor.redact(value, restrictedPolicy({ [DataClassEnum.MESSAGE_CONTENT]: 'all' }));

    expect(redacted.redaction).toEqual({ hidden: ['subject'], wholeBlocks: [], filtered });
  });

  it('hides a key named redaction below the item, which only the item itself carries as its note', () => {
    const subscriber = Object.assign(new ProfileDto(), {
      subscriberId: 'sub-1',
      redaction: { secret: 'jane@acme.com' },
    });
    const value = activity({ subscriber });

    const redacted = ActivityRedactor.redact(value, restrictedPolicy({}));

    expect(redacted.subscriber).toEqual({ subscriberId: 'sub-1', redaction: { secret: H } });
    expect(redacted.redaction).toEqual({ hidden: [], wholeBlocks: ['subscriber.redaction'], filtered: [] });
  });

  it('lists no whole block for an empty object or array, which hides nothing', () => {
    const value = Object.assign(
      activity({
        payload: {},
        raw: '[]',
        subscriber: Object.assign(new ProfileDto(), { subscriberId: 'sub-1', email: null, data: {} }),
      }),
      { extra: [] }
    );

    const redacted = ActivityRedactor.redact(value, HIDE_ALL) as ActivityDto & Record<string, unknown>;

    expect(redacted).toMatchObject({ payload: {}, raw: '[]', subscriber: { data: {} }, extra: [] });
    expect(redacted.redaction).toEqual({ hidden: ['subject'], wholeBlocks: [], filtered: [] });
  });

  it('keeps an empty JSON string, which holds nothing to hide', () => {
    for (const policy of [HIDE_ALL, SENSITIVE_ONLY]) {
      const redacted = ActivityRedactor.redact(activity({ raw: '' }), policy);

      expect(redacted.raw).toBe('');
      expect(redacted.redaction?.wholeBlocks).not.toContain('raw');
    }
  });

  it('hides a whole JSON string that does not parse', () => {
    const redacted = ActivityRedactor.redact(activity({ raw: 'not json {' }), HIDE_ALL);

    expect(redacted.raw).toBe(H);
    expect(redacted.redaction?.wholeBlocks).toContain('raw');
  });

  it('keeps a key named __proto__ from parsed JSON as a key', () => {
    const redacted = ActivityRedactor.redact(activity({ raw: '{"__proto__":{"x":1}}' }), HIDE_ALL);

    expect(JSON.parse(redacted.raw as string)).toEqual(JSON.parse(`{"__proto__":{"x":"${H}"}}`));
  });

  it('hides a field whose value has the wrong shape whole, and refuses an item that is not an object', () => {
    const value = activity({ subscriber: 'sub-1' as unknown as ProfileDto });

    const redacted = ActivityRedactor.redact(value, restrictedPolicy({}));

    expect(redacted.subscriber).toBe(H);
    expect(redacted.redaction?.hidden).toEqual(['subscriber']);
    expect(() => ActivityRedactor.redact('a1' as unknown as ActivityDto, HIDE_ALL)).toThrow(TypeError);
  });

  it('hides whole what a policy without a mode for its class covers', () => {
    const policy = {
      ...SENSITIVE_ONLY,
      modes: { [DataClassEnum.MESSAGE_CONTENT]: 'visible' },
    } as RestrictedRedactionPolicy;

    const redacted = ActivityRedactor.redact(activity(), policy);

    expect(redacted.payload).toEqual({ otp: H, amount: H, paid: H, note: null, items: [{ name: H }] });
    expect(redacted.subscriber?.email).toBe(H);
  });

  it('refuses a rule it cannot read instead of guessing', () => {
    const redactor = defineRedactor<{ email: string }>({ email: { unknown: true } as unknown as DataClassEnum });

    expect(() => redactor.redact({ email: 'e@x.co' }, HIDE_ALL)).toThrow('Unknown redaction rule at "email"');
  });
});

describe('Sensitive fields only', () => {
  it('hides the matching keys inside a string value that holds JSON, and leaves a plain string alone', () => {
    const redactor = defineRedactor<{ body: string; note: string; redaction?: RedactionNote }>({
      body: DataClassEnum.PAYLOAD,
      note: DataClassEnum.PAYLOAD,
    });

    const redacted = redactor.redact({ body: '{"otp":"1","city":"Rome"}', note: 'otp is 1' }, SENSITIVE_ONLY);

    expect(JSON.parse(redacted.body)).toEqual({ otp: H, city: 'Rome' });
    expect(redacted.note).toBe('otp is 1');
    expect(redacted.redaction?.hidden).toEqual(['body.otp']);
  });

  it('hides only the keys that match the word list, and everything under them', () => {
    const value = activity({ payload: { otp: '1234', secretAnswer: { pet: 'Rex' }, amount: 12 } });

    const redacted = ActivityRedactor.redact(value, SENSITIVE_ONLY);

    expect(redacted.payload).toEqual({ otp: H, secretAnswer: { pet: H }, amount: 12 });
    expect(redacted.redaction).toEqual({
      hidden: ['payload.otp', 'raw.secret', 'raw.step.otp'],
      wholeBlocks: ['payload.secretAnswer'],
      filtered: [],
    });
  });

  it('looks inside JSON strings, the JSON block itself and strings nested in a block', () => {
    const value = activity({ payload: { body: JSON.stringify({ otp: '1', city: 'Rome' }) } });

    const redacted = ActivityRedactor.redact(value, SENSITIVE_ONLY);

    expect(JSON.parse(redacted.payload.body as string)).toEqual({ otp: H, city: 'Rome' });
    expect(JSON.parse(redacted.raw as string)).toEqual({ secret: H, step: { otp: H }, region: 'eu' });
    expect(redacted.redaction?.hidden).toEqual(['payload.body.otp', 'raw.secret', 'raw.step.otp']);
  });

  it('leaves a JSON string that matches nothing exactly as it was', () => {
    const raw = '{ "region": "eu" }';

    expect(ActivityRedactor.redact(activity({ raw }), SENSITIVE_ONLY).raw).toBe(raw);
  });

  it('hides a whole block under a key that matches the word list', () => {
    class EnvelopeDto {
      secretPart: { payload: Record<string, unknown> };
      label: string;
      redaction?: RedactionNote;
    }
    const PartRedactor = defineRedactor<EnvelopeDto['secretPart']>({ payload: { block: DataClassEnum.PAYLOAD } });
    const redactor = defineRedactor<EnvelopeDto>({ secretPart: PartRedactor, label: DataClassEnum.PAYLOAD });

    const redacted = redactor.redact({ secretPart: { payload: { city: 'Rome' } }, label: 'x' }, SENSITIVE_ONLY);

    expect(redacted.secretPart).toEqual({ payload: { city: H } });
    expect(redacted.label).toBe('x');
    expect(redacted.redaction?.wholeBlocks).toEqual(['secretPart.payload']);
  });

  it('hides the keys of a JSON string that starts with a byte order mark, as the matcher reads it', () => {
    const value = activity({ payload: { body: '﻿{"otp":"1","city":"Rome"}' } });

    const redacted = ActivityRedactor.redact(value, SENSITIVE_ONLY);

    expect(JSON.parse(redacted.payload.body as string)).toEqual({ otp: H, city: 'Rome' });
  });

  it('parses a JSON string at most twice, however many of its keys match', () => {
    const body = JSON.stringify(Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`otp${index}`, 'x'])));
    const parse = vi.spyOn(JSON, 'parse');

    try {
      const redacted = ActivityRedactor.redact(activity({ payload: { body } }), SENSITIVE_ONLY);
      const bodyParses = parse.mock.calls.filter(([text]) => text === body || text === body.trim()).length;

      expect(bodyParses).toBeLessThanOrEqual(2);
      expect(Object.values(JSON.parse(redacted.payload.body as string))).toEqual(Array(500).fill(H));
    } finally {
      parse.mockRestore();
    }
  });

  it('hides a JSON string nested deeper than the walk can go, rather than failing', () => {
    const deep = `${'['.repeat(20_000)}{"otp":"1"}${']'.repeat(20_000)}`;

    const redacted = ActivityRedactor.redact(activity({ payload: { body: deep } }), SENSITIVE_ONLY);

    // The matcher stops at its depth cap and reports the rest as one match: the shape above it stays, the rest is hidden.
    expect(redacted.payload.body).toContain(H);
    expect(redacted.payload.body).not.toContain('otp');
    expect(redacted.payload.body).not.toContain('"1"');
  });
});

describe('deeply nested blocks', () => {
  it('keeps the shape of a hidden block to a fixed depth and hides the rest as one value', () => {
    let payload: Record<string, unknown> = { leaf: 'x' };
    for (let depth = 0; depth < 20_000; depth += 1) {
      payload = { child: payload };
    }

    const redacted = ActivityRedactor.redact(activity({ payload }), HIDE_ALL);

    let node = redacted.payload as RedactableValue;
    let levels = 0;
    while (node !== null && typeof node === 'object') {
      node = (node as { child?: RedactableValue }).child;
      levels += 1;
    }
    expect(node).toBe(H);
    expect(levels).toBe(32);
  });

  it('keeps the shape of a hidden JSON block to the same depth and hides the rest as one value', () => {
    const raw = `${'['.repeat(20_000)}1${']'.repeat(20_000)}`;

    const redacted = ActivityRedactor.redact(activity({ raw }), HIDE_ALL);

    expect(redacted.raw).toBe(`${'['.repeat(32)}"${H}"${']'.repeat(32)}`);
  });
});

describe('when', () => {
  class MessageDto {
    senderType: 'subscriber' | 'agent';
    senderName?: string;
    content: string;
  }
  const MessageRedactor = defineRedactor<MessageDto>({
    senderType: 'visible',
    senderName: when((_name, message) => message.senderType === 'agent', 'visible', DataClassEnum.SUBSCRIBER_PROFILE),
    content: when(
      (_content, _message, policy) => policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] === 'all',
      DataClassEnum.SUBSCRIBER_PROFILE,
      DataClassEnum.MESSAGE_CONTENT
    ),
  });

  it('applies the rule only where the predicate holds', () => {
    const fromSubscriber = MessageRedactor.redact(
      { senderType: 'subscriber', senderName: 'Jane', content: 'Hi' },
      HIDE_ALL
    );
    const fromAgent = MessageRedactor.redact({ senderType: 'agent', senderName: 'Bot', content: 'Hi' }, HIDE_ALL);

    expect(fromSubscriber.senderName).toBe(H);
    expect(fromAgent.senderName).toBe('Bot');
  });

  it('applies the otherwise rule to a case the predicate does not name, such as a sender type added later', () => {
    const fromNewSender = MessageRedactor.redact(
      { senderType: 'operator' as MessageDto['senderType'], senderName: 'Omer', content: 'Hi' },
      HIDE_ALL
    );

    expect(fromNewSender.senderName).toBe(H);
  });

  it('passes the policy, for a value that more than one option hides', () => {
    const policy = restrictedPolicy({ [DataClassEnum.MESSAGE_CONTENT]: 'all' });

    expect(MessageRedactor.redact({ senderType: 'agent', content: 'Hi' }, policy).content).toBe(H);
  });
});

describe('custom', () => {
  it('records the value as hidden when it returns something else', () => {
    const redactor = defineRedactor<{ url: string; path: string; redaction?: RedactionNote }>({
      url: custom((url, policy) =>
        policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] === 'all' ? url.replace(/=[^&]*/g, `=${H}`) : url
      ),
      path: custom((path) => path),
    });

    const redacted = redactor.redact({ url: '/v1/x?email=a@b.co&limit=10', path: '/v1/x' }, HIDE_ALL);

    expect(redacted.url).toBe(`/v1/x?email=${H}&limit=${H}`);
    expect(redacted.redaction?.hidden).toEqual(['url']);
  });
});

describe('exceptOwnSubscriber', () => {
  const OwnProfileRedactor = exceptOwnSubscriber(ProfileRedactor);
  const OwnActivityRedactor = defineRedactor<ActivityDto>(
    {
      _id: 'visible',
      subject: DataClassEnum.MESSAGE_CONTENT,
      payload: { block: DataClassEnum.PAYLOAD },
      subscriber: OwnProfileRedactor,
      raw: { block: DataClassEnum.STEP_DATA, json: true },
    },
    'ActivityDto'
  );
  const HIDE_ALL_FOR_MEMBER: RestrictedRedactionPolicy = { ...HIDE_ALL, ownSubscriberIds: ['sub-1'] };

  function profile(subscriberId: string): ProfileDto {
    return Object.assign(new ProfileDto(), { subscriberId, email: 'jane@acme.com', data: { plan: 'pro' } });
  }

  it("shows the caller's own subscriber as it is, as the response and inside one", () => {
    expect(OwnProfileRedactor.redact(profile('sub-1'), HIDE_ALL_FOR_MEMBER)).toEqual(profile('sub-1'));
    expect(arrayOf(OwnProfileRedactor).redact([profile('sub-1')], HIDE_ALL_FOR_MEMBER)).toEqual([profile('sub-1')]);
    expect(OwnActivityRedactor.redact(activity(), HIDE_ALL_FOR_MEMBER).subscriber).toEqual(activity().subscriber);
  });

  it('hides what was sent to the own subscriber by its own rules', () => {
    const redacted = OwnActivityRedactor.redact(activity(), HIDE_ALL_FOR_MEMBER);

    expect(redacted.subject).toBe(H);
    expect(redacted.payload).toEqual({ otp: H, amount: H, paid: H, note: null, items: [{ name: H }] });
    expect(redacted.redaction).toEqual({ hidden: ['subject'], wholeBlocks: ['payload', 'raw'], filtered: [] });
  });

  it("hides another subscriber's record", () => {
    const redacted = OwnProfileRedactor.redact(profile('sub-2'), HIDE_ALL_FOR_MEMBER);

    expect(redacted).toEqual({
      subscriberId: 'sub-2',
      email: H,
      data: { plan: H },
      redaction: { hidden: ['email'], wholeBlocks: ['data'], filtered: [] },
    });
  });

  it('reads whose record it is from the policy alone: an ID the record carries elsewhere counts for nothing', () => {
    const claimsOwnElsewhere = Object.assign(profile('sub-2'), { data: { subscriberId: 'sub-1' }, _id: 'sub-1' });

    expect(OwnProfileRedactor.redact(claimsOwnElsewhere, HIDE_ALL_FOR_MEMBER).email).toBe(H);
    expect(OwnProfileRedactor.redact(profile('SUB-1'), HIDE_ALL_FOR_MEMBER).email).toBe(H);
    expect(OwnProfileRedactor.redact(profile('sub-1'), HIDE_ALL).email).toBe(H);
  });
});

describe('arrayOf, listOf and pageOf', () => {
  it('gives each element of a bare array its own note', () => {
    const redacted = arrayOf(ActivityRedactor).redact([activity(), activity({ _id: 'a2' })], HIDE_ALL);

    expect(redacted.map((item) => item.redaction?.hidden)).toEqual([
      ['subject', 'subscriber.email'],
      ['subject', 'subscriber.email'],
    ]);
  });

  it('records the elements of an array field in the note of the item holding it', () => {
    class ThreadDto {
      messages: ProfileDto[];
      redaction?: RedactionNote;
    }
    const redactor = defineRedactor<ThreadDto>({ messages: arrayOf(ProfileRedactor) });

    const redacted = redactor.redact({ messages: [{ subscriberId: 's', email: 'e@x.co' }] }, HIDE_ALL);

    expect(redacted.messages).toEqual([{ subscriberId: 's', email: H }]);
    expect(redacted.redaction?.hidden).toEqual(['messages.0.email']);
  });

  it('notes each item of a page and leaves the page without a note', () => {
    class ActivitiesPageDto {
      data: ActivityDto[];
      page: number;
      hasMore: boolean;
    }
    const redactor = defineRedactor<ActivitiesPageDto>({
      data: listOf(ActivityRedactor),
      page: 'visible',
      hasMore: 'visible',
    });

    const redacted = redactor.redact({ data: [activity()], page: 0, hasMore: false }, HIDE_ALL);

    expect(redacted).not.toHaveProperty('redaction');
    expect(redacted.page).toBe(0);
    expect(redacted.data[0].redaction?.hidden).toEqual(['subject', 'subscriber.email']);
  });

  it('notes a page only for what its own fields hid', () => {
    const redacted = pageOf(ActivityRedactor, 'data').redact(
      Object.assign({ data: [activity()] }, { owner: 'jane@acme.com' }),
      HIDE_ALL
    ) as { data: ActivityDto[]; redaction?: RedactionNote };

    expect(redacted.redaction).toEqual({ hidden: ['owner'], wholeBlocks: [], filtered: [] });
    expect(redacted.data[0].redaction?.hidden).toEqual(['subject', 'subscriber.email']);
  });
});

describe('arrayOf with a rule', () => {
  it('redacts each element by the rule, whose predicate gets the element and the array', () => {
    class ThreadDto {
      people: (string | ProfileDto)[];
      redaction?: RedactionNote;
    }
    const parents: unknown[] = [];
    const redactor = defineRedactor<ThreadDto>({
      people: arrayOf(
        when(
          (person: string | ProfileDto, people: readonly (string | ProfileDto)[]) => {
            parents.push(people);

            return typeof person === 'string';
          },
          'visible',
          ProfileRedactor
        )
      ),
    });
    const people = ['sub-1', { subscriberId: 'sub-2', email: 'jane@acme.com' }];

    const redacted = redactor.redact({ people }, HIDE_ALL);

    expect(redacted.people).toEqual(['sub-1', { subscriberId: 'sub-2', email: H }]);
    expect(redacted.redaction?.hidden).toEqual(['people.1.email']);
    expect(parents).toEqual([people, people]);
  });

  it('gives a rule made a redactor the object holding the field as its parent', () => {
    class ContactDto {
      kind: string;
      address: unknown;
      redaction?: RedactionNote;
    }
    const AddressRedactor = redactorOf(
      when((_address: RedactableValue, contact: unknown) => (contact as ContactDto).kind === 'agent', 'visible', {
        block: DataClassEnum.SUBSCRIBER_PROFILE,
      }),
      'Address'
    );
    const redactor = defineRedactor<ContactDto>({ kind: 'visible', address: AddressRedactor });

    expect(redactor.redact({ kind: 'agent', address: { email: 'bot@acme.com' } }, HIDE_ALL).address).toEqual({
      email: 'bot@acme.com',
    });
    expect(redactor.redact({ kind: 'person', address: { email: 'jane@acme.com' } }, HIDE_ALL).address).toEqual({
      email: H,
    });
  });

  it('refuses a response that is an array of values a rule describes, as it has no item to note', () => {
    expect(() => arrayOf<string>(DataClassEnum.SUBSCRIBER_PROFILE).redact(['jane@acme.com'], HIDE_ALL)).toThrow(
      TypeError
    );
  });
});

describe('jsonOf', () => {
  class LogDto {
    body: string;
    redaction?: RedactionNote;
  }
  const LogRedactor = defineRedactor<LogDto>({ body: jsonOf(ActivityRedactor) }, 'LogDto');

  it('redacts the JSON a string holds field by field, and lists the paths inside it in the note', () => {
    const stored = JSON.stringify({ _id: 'a1', subject: 'Hi', payload: { otp: '1' } });

    const redacted = LogRedactor.redact({ body: stored }, HIDE_ALL);

    expect(JSON.parse(redacted.body)).toEqual({ _id: 'a1', subject: H, payload: { otp: H } });
    expect(redacted.redaction).toEqual({ hidden: ['body.subject'], wholeBlocks: ['body.payload'], filtered: [] });
  });

  it('returns the string as it was when nothing in it was hidden', () => {
    const stored = '{ "_id": "a1",  "subject": "Your code" }';

    expect(LogRedactor.redact({ body: stored }, restrictedPolicy({})).body).toBe(stored);
  });

  it('counts the keys on the way to a value from the JSON root, not from the field that holds the string', () => {
    const policy = restrictedPolicy({ [DataClassEnum.PAYLOAD]: 'sensitive' }, ['otp', 'body']);
    const stored = JSON.stringify({ _id: 'a1', subject: 'Hi', payload: { otp: '1', city: 'Rome' } });

    expect(JSON.parse(LogRedactor.redact({ body: stored }, policy).body)).toEqual({
      _id: 'a1',
      subject: 'Hi',
      payload: { otp: H, city: 'Rome' },
    });
  });

  it('never returns the stored string once a value in it was hidden, even into a list item’s own note', () => {
    class PageLogDto {
      body: string;
      redaction?: RedactionNote;
    }
    const PageLogRedactor = defineRedactor<PageLogDto>({ body: jsonOf(pageOf(ProfileRedactor, 'data')) });
    const stored = JSON.stringify({ data: [{ subscriberId: 'sub-1', email: 'jane@acme.com' }] });

    expect(PageLogRedactor.redact({ body: stored }, HIDE_ALL).body).not.toContain('jane@acme.com');
  });

  it('hides whole a string that does not parse or holds another shape, and keeps an empty one', () => {
    expect(LogRedactor.redact({ body: '{"_id":' }, HIDE_ALL)).toEqual({
      body: H,
      redaction: { hidden: ['body'], wholeBlocks: [], filtered: [] },
    });
    expect(LogRedactor.redact({ body: '["a1"]' }, HIDE_ALL).body).toBe(H);
    expect(LogRedactor.redact({ body: 'null' }, HIDE_ALL).body).toBe(H);
    expect(LogRedactor.redact({ body: '' }, HIDE_ALL)).toEqual({ body: '' });
  });
});
