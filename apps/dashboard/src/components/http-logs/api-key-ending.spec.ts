import { describe, expect, it } from 'vitest';
import { formatApiKeyEnding, isApiKeyLast4, toApiKeyLast4 } from './api-key-ending';

describe('formatApiKeyEnding', () => {
  it('writes the ending like the API keys page', () => {
    expect(formatApiKeyEnding('1a2b')).toBe('…1a2b');
  });

  it('shows nothing for a request made without a key', () => {
    expect(formatApiKeyEnding('')).toBeUndefined();
    expect(formatApiKeyEnding(null)).toBeUndefined();
  });
});

describe('toApiKeyLast4', () => {
  it('keeps an ending as typed', () => {
    expect(toApiKeyLast4('1a')).toBe('1a');
    expect(toApiKeyLast4('1a2b')).toBe('1a2b');
  });

  it('drops the ellipsis and spaces of an ending copied from the API keys page', () => {
    expect(toApiKeyLast4(' …1a2b ')).toBe('1a2b');
    expect(toApiKeyLast4('...1a2b')).toBe('1a2b');
  });

  it('drops characters an ending never has', () => {
    expect(toApiKeyLast4('1a-2b')).toBe('1a2b');
  });

  it('keeps only the last 4 characters of a whole key', () => {
    expect(toApiKeyLast4('0123456789abcdef0123456789ab1a2b')).toBe('1a2b');
  });
});

describe('isApiKeyLast4', () => {
  it('accepts only a whole ending', () => {
    expect(isApiKeyLast4('1a2b')).toBe(true);
    expect(isApiKeyLast4('1a2')).toBe(false);
    expect(isApiKeyLast4('1a-b')).toBe(false);
    expect(isApiKeyLast4('')).toBe(false);
  });
});
