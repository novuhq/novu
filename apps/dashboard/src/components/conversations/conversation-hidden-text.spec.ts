import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { splitHiddenText } from './conversation-hidden-text';

const HIDDEN = { type: 'hidden' } as const;

function text(value: string) {
  return { type: 'text', text: value } as const;
}

describe('splitHiddenText', () => {
  it('keeps text without hidden values as one part', () => {
    expect(splitHiddenText('Approved issueRefund · Ada')).toEqual([text('Approved issueRefund · Ada')]);
  });

  it('has no parts for an empty text', () => {
    expect(splitHiddenText('')).toEqual([]);
  });

  it('is one hidden part for a value Hide hid', () => {
    expect(splitHiddenText(HIDDEN_VALUE)).toEqual([HIDDEN]);
  });

  it('splits a line around each value Hide hid', () => {
    expect(splitHiddenText(`Answered by ${HIDDEN_VALUE}: ${HIDDEN_VALUE}`)).toEqual([
      text('Answered by '),
      HIDDEN,
      text(': '),
      HIDDEN,
    ]);
    expect(splitHiddenText(`Card updated: ${HIDDEN_VALUE}`)).toEqual([text('Card updated: '), HIDDEN]);
  });
});
