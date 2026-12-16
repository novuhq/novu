import type { RedactionPolicy } from '@novu/application-generic';
import {
  createSensitiveFieldMatcher,
  type DataPrivacySettings,
  HIDDEN_VALUE,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { expect } from 'chai';
import { ListenMessageDto } from './human-listen.dto';
import { ListenMessagesResponseRedactor } from './human-listen.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  const settings = resolveDataPrivacySettings({ hide: { enabled: true, ...hide } });

  return {
    restricted: true,
    modes: resolveHideModes(settings),
    matcher: createSensitiveFieldMatcher(settings.sensitiveFields),
  };
}

function answer(): ListenMessageDto {
  return {
    id: 'message-1',
    conversationId: 'thread-1',
    channel: 'telegram',
    from: { id: 'maya', name: 'Maya Cohen', isOperator: false, fullAccess: true },
    text: 'Yes, ship it',
    at: '2026-12-16T10:00:00.000Z',
    answersMessageId: 'hi_1',
    round: 0,
    isDirectMessage: true,
    answer: { status: 'answered', optionId: 'opt_1', text: 'Yes, ship it' },
    attachments: [{ type: 'image', name: 'screenshot.png', size: 1024 }],
  };
}

describe('ListenMessagesResponseRedactor', () => {
  it('hides what a person wrote and their name, keeping the IDs, the round and the cursor', () => {
    const redacted = ListenMessagesResponseRedactor.redact({ data: [answer()], next: 'cursor-2' }, hiding({}));

    expect(redacted).to.deep.equal({
      next: 'cursor-2',
      data: [
        {
          ...answer(),
          from: { id: 'maya', name: H, isOperator: false, fullAccess: true },
          text: H,
          answer: { status: 'answered', optionId: 'opt_1', text: H },
          attachments: [{ type: 'image', name: H, size: 1024 }],
          redaction: {
            hidden: ['from.name', 'text', 'answer.text', 'attachments.0.name'],
            wholeBlocks: [],
            filtered: [],
          },
        },
      ],
    });
  });

  it('keeps the name with Subscriber details unchecked', () => {
    const redacted = ListenMessagesResponseRedactor.redact(
      { data: [answer()], next: 'cursor-2' },
      hiding({ subscriber: false })
    );

    expect(redacted.data[0]).to.deep.include({ from: answer().from, text: H });
  });
});
