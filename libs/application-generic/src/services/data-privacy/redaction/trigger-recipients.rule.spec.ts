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
import { TriggerRecipientsRedactor } from './trigger-recipients.rule';

const H = HIDDEN_VALUE;

const SUBSCRIBER_HIDDEN: RestrictedRedactionPolicy = {
  restricted: true,
  modes: {
    ...Object.fromEntries(Object.values(DataClassEnum).map((dataClass) => [dataClass, 'visible'])),
    [DataClassEnum.SUBSCRIBER_PROFILE]: 'all',
    [DataClassEnum.SUBSCRIBER_CREDENTIALS]: 'all',
  } as Record<DataClassEnum, HideMode>,
  matcher: createSensitiveFieldMatcher([]),
  ownSubscriberIds: [],
};

type RunDto = { to?: unknown; redaction?: RedactionNote };

const RunRedactor = defineRedactor<RunDto>({ to: TriggerRecipientsRedactor }, 'Run');

describe('TriggerRecipientsRedactor', () => {
  it('keeps the topics a run reached a subscriber through, all IDs and keys', () => {
    const topics = [
      {
        _topicId: 'topic-1',
        topicKey: 'orders',
        _topicSubscriptionId: 'sub-1',
        subscriptionIdentifier: 'tk_orders:si_a',
      },
    ];

    const run = RunRedactor.redact({ to: { subscriberId: 'a', topics } }, SUBSCRIBER_HIDDEN);

    expect(run.to).toEqual({ subscriberId: 'a', topics });
    expect(run.redaction?.wholeBlocks ?? []).not.toContain('to.topics');
  });

  it("hides a subscriber's details given in to, and keeps a topic and a plain subscriber ID", () => {
    const run = RunRedactor.redact(
      {
        to: [
          'b',
          { type: 'Topic', topicKey: 'orders' },
          { subscriberId: 'c', email: 'c@example.com', firstName: 'C', locale: 'en_US' },
        ],
      },
      SUBSCRIBER_HIDDEN
    );

    expect(run.to).toEqual([
      'b',
      { type: 'Topic', topicKey: 'orders' },
      { subscriberId: 'c', email: H, firstName: H, locale: 'en_US' },
    ]);
  });
});
