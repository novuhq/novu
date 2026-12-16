import { type RedactionPolicy } from '@novu/application-generic';
import {
  ChannelTypeEnum,
  createSensitiveFieldMatcher,
  type DataPrivacySettings,
  HIDDEN_VALUE,
  resolveDataPrivacySettings,
  resolveHideModes,
  SeverityLevelEnum,
} from '@novu/shared';
import { expect } from 'chai';
import { InboxNotificationDto } from './inbox-notification.dto';
import { InboxNotificationDtoRedactor } from './inbox-notification.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  const settings = resolveDataPrivacySettings({ hide: { enabled: true, ...hide }, sensitiveFields: ['otp'] });

  return { restricted: true, modes: resolveHideModes(settings), matcher: createSensitiveFieldMatcher(['otp']) };
}

function notification(): InboxNotificationDto {
  return {
    id: 'message-1',
    transactionId: 'transaction-1',
    subject: 'Welcome, Ada',
    body: 'Your code is 424242',
    to: { id: 'subscriber-1', subscriberId: 'ada', firstName: 'Ada', lastName: 'Lovelace' },
    isRead: false,
    isSeen: false,
    isArchived: false,
    isSnoozed: false,
    createdAt: '2026-12-16T10:00:00.000Z',
    channelType: ChannelTypeEnum.IN_APP,
    primaryAction: { label: 'Open', isCompleted: false, redirect: { url: 'https://example.com/o/1', target: '_self' } },
    data: { otp: '424242', orderId: 'order-1' },
    workflow: {
      id: 'workflow-1',
      identifier: 'welcome',
      name: 'Welcome',
      critical: false,
      severity: SeverityLevelEnum.NONE,
    },
    severity: SeverityLevelEnum.NONE,
  };
}

describe('InboxNotificationDtoRedactor', () => {
  it('hides content, actions and data with Message content, and the recipient with Subscriber details', () => {
    const redacted = InboxNotificationDtoRedactor.redact(notification(), hiding({}));

    expect(redacted).to.deep.include({
      id: 'message-1',
      subject: H,
      body: H,
      to: { id: 'subscriber-1', subscriberId: 'ada', firstName: H, lastName: H },
      primaryAction: { label: H, isCompleted: false, redirect: { url: H, target: '_self' } },
      data: { otp: H, orderId: H },
      isRead: false,
    });
    expect(redacted.workflow).to.deep.equal(notification().workflow);
  });

  it('hides data as a payload while Message content is unchecked, the matching keys only with Sensitive fields only', () => {
    const allFields = InboxNotificationDtoRedactor.redact(
      notification(),
      hiding({ messageContent: false, subscriber: false })
    );
    expect(allFields).to.deep.include({ body: 'Your code is 424242', data: { otp: H, orderId: H } });

    const sensitiveOnly = InboxNotificationDtoRedactor.redact(
      notification(),
      hiding({ payload: 'sensitive', messageContent: false, subscriber: false })
    );
    expect(sensitiveOnly.data).to.deep.equal({ otp: H, orderId: 'order-1' });
    expect(sensitiveOnly.redaction).to.deep.equal({ hidden: ['data.otp'], wholeBlocks: [], filtered: [] });

    const payloadOff = InboxNotificationDtoRedactor.redact(
      notification(),
      hiding({ payload: 'off', messageContent: false, subscriber: false })
    );
    expect(payloadOff).to.deep.equal(notification());
  });
});
