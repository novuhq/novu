import type { RedactionPolicy } from '@novu/application-generic';
import {
  createSensitiveFieldMatcher,
  type DataPrivacySettings,
  HIDDEN_VALUE,
  HumanAddressVerificationStateEnum,
  HumanChannelViaEnum,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { expect } from 'chai';
import type { GetContactResult } from '../usecases/get-contact/get-contact.usecase';
import { HumanContactDto } from './list-contacts.dto';
import {
  GetContactResultRedactor,
  ListContactsResponseDtoRedactor,
  UpdateContactResponseDtoRedactor,
} from './list-contacts.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  const settings = resolveDataPrivacySettings({ hide: { enabled: true, ...hide } });

  return {
    restricted: true,
    modes: resolveHideModes(settings),
    matcher: createSensitiveFieldMatcher(settings.sensitiveFields),
  };
}

function contact(): HumanContactDto {
  return {
    id: 'maya',
    firstName: 'Maya',
    lastName: 'Cohen',
    email: 'maya@example.com',
    emailVerification: {
      address: 'maya@example.com',
      status: HumanAddressVerificationStateEnum.VERIFIED,
      verifiedAt: '2026-12-15T10:00:00.000Z',
      pending: { address: 'maya@new.example.com', requestedAt: '2026-12-16T10:00:00.000Z' },
    },
    phone: '+15551234567',
    data: { role: 'CFO', vip: true },
    channels: [
      {
        via: HumanChannelViaEnum.SLACK,
        connectedAt: '2026-12-15T10:00:00.000Z',
        handle: 'Maya Cohen',
        workspace: 'acme.slack.com',
        isDefault: true,
      },
      { via: HumanChannelViaEnum.EMAIL, address: 'maya@example.com', isDefault: false },
    ],
    defaultVia: HumanChannelViaEnum.SLACK,
    status: 'joined',
    isOperator: false,
    listenTo: true,
    fullAccess: false,
    invite: { url: 'https://agentinbox.md/i/abc', expiresAt: '2026-12-20T10:00:00.000Z' },
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-16T09:00:00.000Z',
  };
}

describe('Human contact redactors', () => {
  it('hides what describes a contact and where they are reached, keeping the ID, channels, switches and invite', () => {
    const redacted = ListContactsResponseDtoRedactor.redact({ data: [contact()], next: null }, hiding({}));

    expect(redacted).to.deep.equal({
      next: null,
      data: [
        {
          ...contact(),
          firstName: H,
          lastName: H,
          email: H,
          emailVerification: {
            address: H,
            status: HumanAddressVerificationStateEnum.VERIFIED,
            verifiedAt: '2026-12-15T10:00:00.000Z',
            pending: { address: H, requestedAt: '2026-12-16T10:00:00.000Z' },
          },
          phone: H,
          data: { role: H, vip: H },
          channels: [
            {
              via: HumanChannelViaEnum.SLACK,
              connectedAt: '2026-12-15T10:00:00.000Z',
              handle: H,
              workspace: H,
              isDefault: true,
            },
            { via: HumanChannelViaEnum.EMAIL, address: H, isDefault: false },
          ],
          redaction: {
            hidden: [
              'firstName',
              'lastName',
              'email',
              'emailVerification.address',
              'emailVerification.pending.address',
              'phone',
              'channels.0.handle',
              'channels.0.workspace',
              'channels.1.address',
            ],
            wholeBlocks: ['data'],
            filtered: [],
          },
        },
      ],
    });
  });

  it('shows a contact whole while Subscriber details is unchecked', () => {
    const page = { data: [contact()], next: null };

    expect(ListContactsResponseDtoRedactor.redact(page, hiding({ subscriber: false }))).to.deep.equal(page);
  });

  it('hides the same of a single contact, with the statuses of the channels kept', () => {
    const single: GetContactResult = {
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

    expect(GetContactResultRedactor.redact(single, hiding({}))).to.deep.equal({
      ...single,
      firstName: H,
      email: H,
      data: { role: H },
      channels: [
        { ...single.channels[0], address: H },
        { ...single.channels[1], handle: H },
      ],
      redaction: {
        hidden: ['firstName', 'email', 'channels.0.address', 'channels.1.handle'],
        wholeBlocks: ['data'],
        filtered: [],
      },
    });
  });

  it('leaves the switches of an updated contact as they are', () => {
    const updated = { id: 'maya', listenTo: true, fullAccess: true };

    expect(UpdateContactResponseDtoRedactor.redact(updated, hiding({}))).to.deep.equal(updated);
  });
});
