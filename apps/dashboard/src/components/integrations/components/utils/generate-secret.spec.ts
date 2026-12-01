import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { generateSecret, getSecretEncodingError, toSecretEncoding } from './generate-secret';

describe('toSecretEncoding', () => {
  it('reads base64 and hex, and anything else as text', () => {
    expect(toSecretEncoding('base64')).toBe('base64');
    expect(toSecretEncoding('hex')).toBe('hex');
    expect(toSecretEncoding('text')).toBe('text');
    expect(toSecretEncoding(undefined)).toBe('text');
    expect(toSecretEncoding('')).toBe('text');
    expect(toSecretEncoding('utf8')).toBe('text');
  });
});

describe('generateSecret', () => {
  it('writes text as base64url of 32 bytes, safe to paste anywhere', () => {
    const secret = generateSecret();

    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(secret, 'base64url')).toHaveLength(32);
    expect(generateSecret('text')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('writes base64 as standard, padded base64 that decodes to 32 bytes', () => {
    const secret = generateSecret('base64');

    expect(secret).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(Buffer.from(secret, 'base64')).toHaveLength(32);
  });

  it('writes hex as 64 hex characters that decode to 32 bytes', () => {
    const secret = generateSecret('hex');

    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(Buffer.from(secret, 'hex')).toHaveLength(32);
  });

  it('makes a different secret every time', () => {
    expect(generateSecret('hex')).not.toBe(generateSecret('hex'));
  });

  it('writes secrets that pass the check for their own encoding', () => {
    for (const encoding of ['text', 'base64', 'hex'] as const) {
      expect(getSecretEncodingError(generateSecret(encoding), encoding)).toBeUndefined();
    }
  });
});

describe('getSecretEncodingError', () => {
  it('takes any text secret', () => {
    expect(getSecretEncodingError('my secret, with spaces & symbols!', 'text')).toBeUndefined();
  });

  it('takes even-length hex in either case', () => {
    expect(getSecretEncodingError('0a1B2c3D', 'hex')).toBeUndefined();
  });

  it('refuses hex with other characters or an odd length', () => {
    expect(getSecretEncodingError('0a1g', 'hex')).toBeDefined();
    expect(getSecretEncodingError('abc', 'hex')).toBeDefined();
    // A text secret Novu's lenient decoder would cut short at the first non-hex character.
    expect(getSecretEncodingError('Ab-_9xYz', 'hex')).toBeDefined();
  });

  it('takes standard base64, with or without padding', () => {
    expect(getSecretEncodingError('c2VjcmV0', 'base64')).toBeUndefined();
    expect(getSecretEncodingError('c2VjcmV0Kw==', 'base64')).toBeUndefined();
    expect(getSecretEncodingError('c2VjcmV0Kw', 'base64')).toBeUndefined();
  });

  it('refuses URL-safe characters and stray symbols under base64', () => {
    expect(getSecretEncodingError('c2Vj-mV0_w', 'base64')).toBeDefined();
    expect(getSecretEncodingError('a$b', 'base64')).toBeDefined();
    expect(getSecretEncodingError('abcde', 'base64')).toBeDefined();
  });
});
