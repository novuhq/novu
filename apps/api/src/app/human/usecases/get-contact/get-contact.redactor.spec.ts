import type { RedactionPolicy } from '@novu/application-generic';
import {
  createSensitiveFieldMatcher,
  HIDDEN_VALUE,
  HumanAddressVerificationStateEnum,
  HumanChannelViaEnum,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { expect } from 'chai';
import { GetContactResultRedactor } from './get-contact.redactor';
import type { GetContactResult } from './get-contact.usecase';

const H = HIDDEN_VALUE;

function hidingEverything(): RedactionPolicy {
  const settings = resolveDataPrivacySettings({ hide: { enabled: true } });

  return {
    restricted: true,
    modes: resolveHideModes(settings),
    matcher: createSensitiveFieldMatcher(settings.sensitiveFields),
  };
}

function contact(): GetContactResult {
  return {
    id: 'maya',
    firstName: 'Maya',
    email: 'maya@example.com',
    data: { role: 'CFO' },
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
    channels: [
      {
        via: HumanChannelViaEnum.EMAIL,
        status: HumanAddressVerificationStateEnum.VERIFIED,
        address: 'm***@example.com',
        verifiedAt: '2026-12-15T10:00:00.000Z',
      },
      { via: HumanChannelViaEnum.TELEGRAM, status: HumanAddressVerificationStateEnum.VERIFIED, handle: '@maya' },
    ],
    listenTo: true,
    fullAccess: false,
  };
}

describe('GetContactResultRedactor', () => {
  it('hides what describes the contact and where they are reached, keeping the ID, statuses and switches', () => {
    expect(GetContactResultRedactor.redact(contact(), hidingEverything())).to.deep.equal({
      ...contact(),
      firstName: H,
      email: H,
      data: { role: H },
      channels: [
        { ...contact().channels[0], address: H },
        { ...contact().channels[1], handle: H },
      ],
      redaction: {
        hidden: ['firstName', 'email', 'channels.0.address', 'channels.1.handle'],
        wholeBlocks: ['data'],
        filtered: [],
      },
    });
  });
});
