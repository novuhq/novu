import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { textLine } from './conversation-text-line';

const HIDDEN = { type: 'hidden' } as const;

function text(value: string) {
  return { type: 'text', text: value } as const;
}

describe('textLine', () => {
  it('joins the template and its fields into one text', () => {
    expect(textLine`Approved ${'issueRefund'} · ${'Ada'}`).toEqual([text('Approved issueRefund · Ada')]);
  });

  it('marks each field Hide hid', () => {
    expect(textLine`Answered by ${HIDDEN_VALUE}: ${HIDDEN_VALUE}`).toEqual([
      text('Answered by '),
      HIDDEN,
      text(': '),
      HIDDEN,
    ]);
    expect(textLine`${HIDDEN_VALUE}`).toEqual([HIDDEN]);
  });

  it('keeps a field that only contains bullets as text', () => {
    expect(textLine`Card updated: ${'card ••••••••1234'}`).toEqual([text('Card updated: card ••••••••1234')]);
    expect(textLine`${`${HIDDEN_VALUE} masked`}`).toEqual([text(`${HIDDEN_VALUE} masked`)]);
  });

  it('has no parts for an empty line', () => {
    expect(textLine`${''}`).toEqual([]);
  });
});
