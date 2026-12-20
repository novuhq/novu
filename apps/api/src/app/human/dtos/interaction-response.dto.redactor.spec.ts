import { buildRedactionPolicy, type RedactionPolicy, UNRESTRICTED_POLICY } from '@novu/application-generic';
import {
  type DataPrivacySettings,
  HIDDEN_VALUE,
  HumanInteractionKindEnum,
  HumanInteractionStatusEnum,
  resolveDataPrivacySettings,
} from '@novu/shared';
import { expect } from 'chai';
import { InteractionResponseDto } from './interaction-response.dto';
import { InteractionResponseDtoRedactor, ListInteractionsResponseRedactor } from './interaction-response.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  return buildRedactionPolicy(resolveDataPrivacySettings({ hide: { enabled: true, ...hide } }));
}

function answeredAsk(): InteractionResponseDto {
  return {
    id: 'hi_1',
    kind: HumanInteractionKindEnum.ASK,
    status: HumanInteractionStatusEnum.ANSWERED,
    content: { cardChrome: { title: 'Which plan does Acme pay for?', body: 'They wrote about a refund.' } },
    from: 'Claude Code',
    to: ['maya'],
    integrationIdentifier: 'telegram-relay',
    platform: 'telegram',
    response: {
      type: 'text',
      text: 'Enterprise, billed yearly',
      respondedBy: 'Maya',
      respondedBySubscriberId: 'maya',
      respondedAt: '2026-12-16T10:05:00.000Z',
    },
    expiresAt: '2026-12-17T10:00:00.000Z',
    createdAt: '2026-12-16T10:00:00.000Z',
  };
}

describe('InteractionResponseDtoRedactor', () => {
  it('hides the question and the answer and who gave it, keeping recipients, IDs and times', () => {
    expect(InteractionResponseDtoRedactor.redact(answeredAsk(), hiding({}))).to.deep.equal({
      ...answeredAsk(),
      content: { cardChrome: { title: H, body: H } },
      response: { ...answeredAsk().response, text: H, respondedBy: H },
      redaction: { hidden: ['response.text', 'response.respondedBy'], wholeBlocks: ['content'], filtered: [] },
    });
  });

  it('hides a stranger’s address among a thread’s recipients, keeping contacts and address-free IDs', () => {
    const toThread: InteractionResponseDto = {
      ...answeredAsk(),
      to: ['maya', 'email:jane@example.com', 'whatsapp:15551234567', 'slack:U123', 'acme:custom'],
      failedTo: ['email:jane@example.com'],
    };

    const redacted = InteractionResponseDtoRedactor.redact(toThread, hiding({ messageContent: false }));

    expect(redacted.to).to.deep.equal(['maya', H, H, 'slack:U123', 'acme:custom']);
    expect(redacted.failedTo).to.deep.equal([H]);
    expect(redacted.redaction?.hidden).to.have.members(['to.1', 'to.2', 'failedTo.0', 'response.respondedBy']);
    expect(InteractionResponseDtoRedactor.redact(toThread, hiding({ subscriber: false })).to).to.deep.equal(
      toThread.to
    );
  });

  it('keeps who answered with Subscriber details unchecked', () => {
    const redacted = InteractionResponseDtoRedactor.redact(answeredAsk(), hiding({ subscriber: false }));

    expect(redacted.response).to.deep.include({ text: H, respondedBy: 'Maya' });
  });

  it('notes each interaction of a list on its own, and shows every value to an unrestricted caller', () => {
    const redacted = ListInteractionsResponseRedactor.redact({ data: [answeredAsk()] }, hiding({}));

    expect(redacted.data[0].redaction?.wholeBlocks).to.deep.equal(['content']);
    expect(InteractionResponseDtoRedactor.redact(answeredAsk(), UNRESTRICTED_POLICY)).to.deep.equal(answeredAsk());
  });
});
