import { type RedactionPolicy, UNRESTRICTED_POLICY } from '@novu/application-generic';
import {
  createSensitiveFieldMatcher,
  type DataPrivacySettings,
  HIDDEN_VALUE,
  HumanInteractionKindEnum,
  HumanInteractionStatusEnum,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { expect } from 'chai';
import { InteractionResponseDto } from './interaction-response.dto';
import { InteractionResponseDtoRedactor, ListInteractionsResponseRedactor } from './interaction-response.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  const settings = resolveDataPrivacySettings({ hide: { enabled: true, ...hide } });

  return {
    restricted: true,
    modes: resolveHideModes(settings),
    matcher: createSensitiveFieldMatcher(settings.sensitiveFields),
  };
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
