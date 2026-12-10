import { describe, expect, it } from 'vitest';
import { payloadLines } from './audit-event-payload-lines';

describe('payloadLines', () => {
  it('numbers the lines and colors keys, strings, numbers, literals and punctuation', () => {
    const lines = payloadLines(JSON.stringify({ action: 'workflow.updated', saves: 2, ip: null, live: true }, null, 2));

    expect(lines.map((line) => line.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(lines[1].tokens.map((token) => [token.kind, token.text])).toEqual([
      ['space', '  '],
      ['key', '"action"'],
      ['punctuation', ':'],
      ['space', ' '],
      ['string', '"workflow.updated"'],
      ['punctuation', ','],
    ]);
    expect(lines[2].tokens.find((token) => token.text === '2')?.kind).toBe('number');
    expect(lines[3].tokens.find((token) => token.text === 'null')?.kind).toBe('literal');
    expect(lines[4].tokens.find((token) => token.text === 'true')?.kind).toBe('literal');
  });

  it('keeps every character of a line, escaped quotes included', () => {
    const payload = JSON.stringify({ name: 'Say "hi"', url: 'https://example.com/a,b:c' }, null, 2);

    for (const line of payloadLines(payload)) {
      expect(line.tokens.map((token) => token.text).join('')).toBe(payload.split('\n')[line.number - 1]);
    }
  });

  it('marks the lines of the changes list, from "changes" to its closing bracket', () => {
    const payload = JSON.stringify(
      {
        id: 'evt_1',
        resource: { type: 'workflow', id: 'wf_1' },
        changes: [
          { field: 'steps.delay.amount', before: 2, after: 4 },
          { field: 'name', before: 'Old', after: 'New' },
        ],
        ip: '192.0.2.88',
      },
      null,
      2
    );
    const lines = payloadLines(payload);
    const marked = lines.filter((line) => line.isChange).map((line) => payload.split('\n')[line.number - 1].trim());

    expect(marked[0]).toBe('"changes": [');
    expect(marked.at(-1)).toBe('],');
    expect(marked).toHaveLength(12);
    expect(lines.find((line) => line.tokens.some((token) => token.text === '"ip"'))?.isChange).toBe(false);
  });

  it('marks nothing when nothing changed', () => {
    const lines = payloadLines(JSON.stringify({ id: 'evt_1', changes: [] }, null, 2));

    expect(lines.some((line) => line.isChange)).toBe(false);
  });
});
