import { buildRedactionPolicy, type RedactionPolicy } from '@novu/application-generic';
import { type DataPrivacySettings, HIDDEN_VALUE, resolveDataPrivacySettings } from '@novu/shared';
import { expect } from 'chai';
import { HumanHostStatusResponseDto } from './human-host.dto';
import { HumanHostStatusResponseDtoRedactor } from './human-host.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  return buildRedactionPolicy(resolveDataPrivacySettings({ hide: { enabled: true, ...hide } }));
}

function status(): HumanHostStatusResponseDto {
  return {
    connected: true,
    lastCheckedAt: '2026-12-24T10:05:00.000Z',
    lastCheckedVia: 'cli',
    lastCheckedHost: 'claude-code',
    hosts: [
      {
        id: 'claude-code',
        via: 'cli',
        connectedAt: '2026-12-24T10:00:00.000Z',
        lastCheckedAt: '2026-12-24T10:05:00.000Z',
      },
    ],
    firstCheckedAt: '2026-12-24T10:01:00.000Z',
    waitingMessage: {
      conversationId: 'thread-1',
      from: 'Maya Cohen',
      subject: 'Refund for order 1234',
      at: '2026-12-24T09:58:00.000Z',
      seenAt: '2026-12-24T10:01:00.000Z',
    },
    listening: {
      computerId: 'computer-1',
      computerName: 'MacBook',
      host: 'claude-code',
      project: '~/projects/app',
      since: '2026-12-24T10:00:00.000Z',
      renewedAt: '2026-12-24T10:04:00.000Z',
      expiresAt: '2026-12-24T10:07:00.000Z',
    },
    cardShown: { at: '2026-12-24T10:02:00.000Z', via: 'cli', host: 'claude-code' },
  };
}

describe('HumanHostStatusResponseDtoRedactor', () => {
  it('hides who wrote the waiting message and its subject, keeping the hosts, the times and the operator’s computer', () => {
    const redacted = HumanHostStatusResponseDtoRedactor.redact(status(), hiding({}));

    expect(redacted).to.deep.equal({
      ...status(),
      waitingMessage: { ...status().waitingMessage, from: H, subject: H },
      redaction: { hidden: ['waitingMessage.from', 'waitingMessage.subject'], wholeBlocks: [], filtered: [] },
    });
  });

  it('follows Subscriber details for the name and Message content and agent conversations for the subject', () => {
    const nameShown = HumanHostStatusResponseDtoRedactor.redact(status(), hiding({ subscriber: false }));
    const subjectShown = HumanHostStatusResponseDtoRedactor.redact(status(), hiding({ messageContent: false }));

    expect(nameShown.waitingMessage).to.deep.include({ from: 'Maya Cohen', subject: H });
    expect(subjectShown.waitingMessage).to.deep.include({ from: H, subject: 'Refund for order 1234' });
  });

  it('leaves a status without a waiting message as it is', () => {
    const nothingWaiting = { ...status(), waitingMessage: null };

    expect(HumanHostStatusResponseDtoRedactor.redact(nothingWaiting, hiding({}))).to.deep.equal(nothingWaiting);
  });
});
