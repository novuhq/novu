import { ChatProviderIdEnum, HIDDEN_VALUE, resolveDataPrivacySettings } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { buildRedactionPolicy } from '../../services/data-privacy/redaction/redaction-policy';
import { SubscriberResponseDto } from './subscriber-response.dto';
import { SubscriberResponseDtoRedactor } from './subscriber-response.dto.redactor';

const H = HIDDEN_VALUE;

function policyHiding({ subscriber }: { subscriber: boolean }, member?: { _id: string }) {
  return buildRedactionPolicy(
    resolveDataPrivacySettings({ hide: { enabled: true, payload: 'all', messageContent: true, subscriber } }),
    member
  );
}

function subscriber(subscriberId = 'user-123'): SubscriberResponseDto {
  return Object.assign(new SubscriberResponseDto(), {
    _id: '64da692e9a94fb2e6449ad07',
    subscriberId,
    _organizationId: 'org-1',
    _environmentId: 'env-1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '+15550100',
    avatar: 'https://example.com/ada.png',
    locale: 'en-GB',
    timezone: 'Europe/London',
    data: { plan: 'pro', seats: 3 },
    channels: [
      {
        providerId: ChatProviderIdEnum.Slack,
        _integrationId: 'integration-1',
        credentials: { webhookUrl: 'https://hooks.slack.com/T/B/x', deviceTokens: ['a', 'b'] },
      },
    ],
    topics: ['news'],
    isOnline: true,
    lastOnlineAt: '2026-12-01T00:00:00.000Z',
    deleted: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
}

describe('SubscriberResponseDtoRedactor', () => {
  it('hides the profile, custom data and channel credentials, keeping every key and the subscriber ID', () => {
    const redacted = SubscriberResponseDtoRedactor.redact(subscriber(), policyHiding({ subscriber: true }));

    expect(redacted).toBeInstanceOf(SubscriberResponseDto);
    expect(redacted).toMatchObject({
      _id: '64da692e9a94fb2e6449ad07',
      subscriberId: 'user-123',
      firstName: H,
      lastName: H,
      email: H,
      phone: H,
      avatar: H,
      locale: 'en-GB',
      timezone: 'Europe/London',
      data: { plan: H, seats: H },
      channels: [
        {
          providerId: ChatProviderIdEnum.Slack,
          _integrationId: 'integration-1',
          credentials: { webhookUrl: H, deviceTokens: [H, H] },
        },
      ],
      topics: ['news'],
      isOnline: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(redacted.redaction).toEqual({
      hidden: ['firstName', 'lastName', 'email', 'phone', 'avatar'],
      wholeBlocks: ['channels.0.credentials', 'data'],
      filtered: [],
    });
  });

  it('keeps every value and writes no note while Subscriber details is unchecked', () => {
    const redacted = SubscriberResponseDtoRedactor.redact(subscriber(), policyHiding({ subscriber: false }));

    expect(redacted).toEqual(subscriber());
    expect(redacted.redaction).toBeUndefined();
  });

  it('keeps the virtual id a stored subscriber carries next to _id', () => {
    const stored = Object.assign(subscriber(), { id: '64da692e9a94fb2e6449ad07' });
    const redacted = SubscriberResponseDtoRedactor.redact(stored, policyHiding({ subscriber: true }));

    expect(redacted).toMatchObject({ id: '64da692e9a94fb2e6449ad07' });
    expect(redacted.redaction?.hidden).not.toContain('id');
  });

  it("shows the member's own subscribers, the dashboard's tester and web chat tester, as they are", () => {
    const policy = policyHiding({ subscriber: true }, { _id: 'member-1' });

    for (const subscriberId of ['member-1', 'novu-dashboard-web-chat:member-1']) {
      expect(SubscriberResponseDtoRedactor.redact(subscriber(subscriberId), policy)).toEqual(subscriber(subscriberId));
    }
  });

  it("hides another member's testers and every subscriber of a caller without a member", () => {
    const policy = policyHiding({ subscriber: true }, { _id: 'member-1' });

    for (const subscriberId of ['member-2', 'novu-dashboard-web-chat:member-2', 'user-123']) {
      expect(SubscriberResponseDtoRedactor.redact(subscriber(subscriberId), policy).email).toBe(H);
    }
    expect(SubscriberResponseDtoRedactor.redact(subscriber('member-1'), policyHiding({ subscriber: true })).email).toBe(
      H
    );
  });

  it('names no subscriber as own for a session without a member ID', () => {
    const policy = policyHiding({ subscriber: true }, { _id: '' });

    expect(policy.restricted && policy.ownSubscriberIds).toEqual([]);
    expect(SubscriberResponseDtoRedactor.redact(subscriber('novu-dashboard-web-chat:'), policy).email).toBe(H);
  });

  it('keeps null and missing values as they are', () => {
    const sparse = Object.assign(new SubscriberResponseDto(), { subscriberId: 'user-123', email: null, data: null });
    const redacted = SubscriberResponseDtoRedactor.redact(sparse, policyHiding({ subscriber: true }));

    expect(redacted).toEqual(sparse);
  });
});
