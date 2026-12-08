import { Liquid } from 'liquidjs';
import { describe, expect, it } from 'vitest';
import { toSentenceArgsValidator } from './to-sentence.validator';

function argsOf(template: string) {
  const [output] = new Liquid().parse(template) as unknown as Array<{
    value: { filters: Array<{ args: Parameters<typeof toSentenceArgsValidator>[1][] }> };
  }>;

  return output.value.filters[0].args;
}

describe('toSentenceArgsValidator', () => {
  it('accepts valid arguments', () => {
    expect(toSentenceArgsValidator({}, ...argsOf("{{ names | toSentence: 'name', 3, 'other' }}"))).to.deep.equal([]);
  });

  it('requires at least one argument', () => {
    expect(toSentenceArgsValidator({})).to.deep.equal([
      { message: 'Expected at least 1 argument', begin: 0, end: 0, value: '' },
    ]);
  });

  it('rejects a negative limit', () => {
    const [issue] = toSentenceArgsValidator({}, ...argsOf("{{ names | toSentence: 'name', -1 }}"));

    expect(issue.message).toBe(
      '"toSentence" expects a number that must be greater than or equal to 0 for argument "limit"'
    );
    expect(issue.value).toBe('-1');
  });

  it('rejects a limit that is not a number', () => {
    const [issue] = toSentenceArgsValidator({}, ...argsOf("{{ names | toSentence: 'name', 'two' }}"));

    expect(issue.message).toMatch(/^"toSentence" expects a number/);
    expect(issue.message).toMatch(/for argument "limit"$/);
  });

  it('requires a key path when asked to', () => {
    const [issue] = toSentenceArgsValidator({ requireKeyPath: true }, ...argsOf("{{ names | toSentence: '' }}"));

    expect(issue.message).toBe('"toSentence" expects a string that must be non-empty for argument "keyPath"');
  });
});
