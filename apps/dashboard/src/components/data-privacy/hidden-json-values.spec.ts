import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { formatJSONString } from '@/utils/string';
import { splitHiddenJsonValues } from './hidden-json-values';

const HIDDEN = { type: 'hidden' } as const;

function text(value: string) {
  return { type: 'text', text: value } as const;
}

describe('splitHiddenJsonValues', () => {
  it('keeps JSON without hidden values as one text', () => {
    const json = formatJSONString(JSON.stringify({ status: 'sent', attempts: 2 }));

    expect(splitHiddenJsonValues(json)).toEqual([text(json)]);
  });

  it('marks each hidden value and keeps its key', () => {
    const json = formatJSONString(JSON.stringify({ otp: HIDDEN_VALUE, plan: 'pro', email: HIDDEN_VALUE }));

    expect(splitHiddenJsonValues(json)).toEqual([
      text('{\n  "otp": '),
      HIDDEN,
      text(',\n  "plan": "pro",\n  "email": '),
      HIDDEN,
      text('\n}'),
    ]);
  });

  it('marks hidden values inside arrays and nested objects', () => {
    const json = formatJSONString(JSON.stringify({ items: [HIDDEN_VALUE], user: { name: HIDDEN_VALUE } }));

    expect(splitHiddenJsonValues(json)).toEqual([
      text('{\n  "items": [\n    '),
      HIDDEN,
      text('\n  ],\n  "user": {\n    "name": '),
      HIDDEN,
      text('\n  }\n}'),
    ]);
  });

  it('leaves a key that reads like a hidden value', () => {
    const json = formatJSONString(JSON.stringify({ [HIDDEN_VALUE]: 'visible' }));

    expect(splitHiddenJsonValues(json)).toEqual([text(json)]);
  });

  it('leaves a value that only contains the hidden marker', () => {
    const json = formatJSONString(
      JSON.stringify({ note: `quoted "${HIDDEN_VALUE}" inside`, tail: `a"${HIDDEN_VALUE}` })
    );

    expect(splitHiddenJsonValues(json)).toEqual([text(json)]);
  });

  it('marks raw data Hide hid whole', () => {
    expect(splitHiddenJsonValues(formatJSONString(HIDDEN_VALUE))).toEqual([HIDDEN]);
  });

  it('keeps text that is not JSON as it is', () => {
    expect(splitHiddenJsonValues('Provider timed out')).toEqual([text('Provider timed out')]);
  });

  it('keeps text that is not JSON as it is, even when it quotes the hidden marker', () => {
    const error = `invalid token "${HIDDEN_VALUE}" at 3`;

    expect(splitHiddenJsonValues(error)).toEqual([text(error)]);
  });
});
