import {
  createSensitiveFieldMatcher,
  DataClassEnum,
  HIDDEN_VALUE,
  type HideMode,
  type RedactionNote,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { maskContactDetails } from './contact-details.rule';
import type { RestrictedRedactionPolicy } from './redaction-policy';
import { defineRedactor } from './redactor';

const H = HIDDEN_VALUE;

function restrictedPolicy(modes: Partial<Record<DataClassEnum, HideMode>>): RestrictedRedactionPolicy {
  const visible = Object.fromEntries(Object.values(DataClassEnum).map((dataClass) => [dataClass, 'visible']));

  return {
    restricted: true,
    modes: { ...visible, ...modes } as Record<DataClassEnum, HideMode>,
    matcher: createSensitiveFieldMatcher([]),
    ownSubscriberIds: [],
  };
}

const SUBSCRIBER_HIDDEN = restrictedPolicy({ [DataClassEnum.SUBSCRIBER_PROFILE]: 'all' });
const PAYLOADS_HIDDEN = restrictedPolicy({ [DataClassEnum.PAYLOAD]: 'all', [DataClassEnum.STEP_DATA]: 'all' });

type ErrorDto = { errorMessage?: string; redaction?: RedactionNote };

const ErrorRedactor = defineRedactor<ErrorDto>({ errorMessage: maskContactDetails }, 'Error');

function masked(errorMessage: string, policy = SUBSCRIBER_HIDDEN) {
  return ErrorRedactor.redact({ errorMessage }, policy);
}

describe('maskContactDetails', () => {
  it('masks the recipient a provider quotes in its error, keeping the rest of the text', () => {
    expect(
      masked(
        'Email address is not verified. The following identities failed the check in region US-EAST-1: jane@acme.com'
      ).errorMessage
    ).toBe(`Email address is not verified. The following identities failed the check in region US-EAST-1: ${H}`);
    expect(masked("The 'To' number +14155550123 is not a valid phone number.").errorMessage).toBe(
      `The 'To' number ${H} is not a valid phone number.`
    );
    expect(masked("Invalid 'To' address: 'jane@acme.com'.").errorMessage).toBe(`Invalid 'To' address: '${H}'.`);
  });

  it('masks every address and phone number, in their usual spellings', () => {
    expect(masked('identities failed: noreply@company.io, jane.doe+orders@mail.acme.co.uk').errorMessage).toBe(
      `identities failed: ${H}, ${H}`
    );
    expect(masked('<josé@acmé.fr> bounced').errorMessage).toBe(`<${H}> bounced`);
    expect(
      masked('To +1 (415) 555-0123, +44 20 7946 0958, +49.30.901820 and +33-1-23-45-67-89 failed').errorMessage
    ).toBe(`To ${H}, ${H}, ${H} and ${H} failed`);
  });

  it('notes the field as hidden only when it masked something', () => {
    expect(masked("The 'To' number +14155550123 is not a valid phone number.").redaction).toEqual({
      hidden: ['errorMessage'],
      wholeBlocks: [],
      filtered: [],
    });
    expect(masked('Provider returned 500 Internal Server Error')).toEqual({
      errorMessage: 'Provider returned 500 Internal Server Error',
    });
  });

  it('keeps IDs, timestamps, versions and plain sentences', () => {
    for (const text of [
      'Message 65f1c2a9e4b0a1b2c3d4e5f6 failed',
      'Retry scheduled at 1734355200000 (in 300000 ms)',
      'Sent at 2026-12-16T10:00:00+02:00, delay +3600 seconds',
      'Upgrade @novu/node@2.6.1 to send this step',
      'Provider returned 500 Internal Server Error',
    ]) {
      expect(masked(text).errorMessage).toBe(text);
    }
  });

  it('keeps the text while Subscriber details is visible', () => {
    const text = "The 'To' number +14155550123 (jane@acme.com) is not a valid phone number.";

    expect(masked(text, PAYLOADS_HIDDEN)).toEqual({ errorMessage: text });
  });
});
