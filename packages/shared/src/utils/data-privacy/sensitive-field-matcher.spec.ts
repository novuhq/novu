import { describe, expect, it } from 'vitest';
import {
  createSensitiveFieldMatcher,
  findSensitiveFieldInPath,
  findSensitiveFields,
  type SensitiveFieldPathSegment,
  splitFieldName,
} from './sensitive-field-matcher';

const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

describe('splitFieldName', () => {
  it('splits camelCase, snake_case and kebab-case into lower-case words', () => {
    expect(splitFieldName('otpCode')).toEqual(['otp', 'code']);
    expect(splitFieldName('user_otp')).toEqual(['user', 'otp']);
    expect(splitFieldName('reset-token')).toEqual(['reset', 'token']);
    expect(splitFieldName('verificationCodeExpiry')).toEqual(['verification', 'code', 'expiry']);
  });

  it('splits an acronym from the word after it', () => {
    expect(splitFieldName('APIKey')).toEqual(['api', 'key']);
    expect(splitFieldName('userAPIKey')).toEqual(['user', 'api', 'key']);
    expect(splitFieldName('OTP')).toEqual(['otp']);
  });

  it('splits letters from digits', () => {
    expect(splitFieldName('otp2')).toEqual(['otp', '2']);
    expect(splitFieldName('v2Token')).toEqual(['v', '2', 'token']);
  });

  it('has no words for a name without letters or digits', () => {
    expect(splitFieldName('__')).toEqual([]);
    expect(splitFieldName('')).toEqual([]);
  });
});

describe('createSensitiveFieldMatcher', () => {
  const matcher = createSensitiveFieldMatcher(['otp', 'apiKey', 'verificationCode', 'token']);

  it('matches a word anywhere in the name, ignoring case', () => {
    expect(matcher.match('otpCode')).toBe('otp');
    expect(matcher.match('user_otp')).toBe('otp');
    expect(matcher.match('OTP')).toBe('otp');
    expect(matcher.match('resetToken')).toBe('token');
  });

  it('matches whole words only', () => {
    expect(matcher.match('footprint')).toBeUndefined();
    expect(matcher.match('tokens')).toBeUndefined();
  });

  it('matches a multi-word entry only when its words sit next to each other, in order', () => {
    expect(matcher.match('verificationCodeExpiry')).toBe('verificationCode');
    expect(matcher.match('userApiKey')).toBe('apiKey');
    expect(matcher.match('APIKey')).toBe('apiKey');
    expect(matcher.match('apiSecretKey')).toBeUndefined();
    expect(matcher.match('keyApi')).toBeUndefined();
  });

  it('matches a field whose digits follow the word, not the other way round', () => {
    expect(matcher.match('otp2')).toBe('otp');
    expect(createSensitiveFieldMatcher(['otp2']).match('otp')).toBeUndefined();
    expect(createSensitiveFieldMatcher(['otp2']).match('otp2Code')).toBe('otp2');
  });

  it('matches a multi-word entry whose words the field writes together', () => {
    const apiKey = createSensitiveFieldMatcher(['apiKey']);

    expect(apiKey.match('apikey')).toBe('apiKey');
    expect(apiKey.match('APIKEY')).toBe('apiKey');
    expect(apiKey.match('x-apikey')).toBe('apiKey');
    expect(apiKey.match('userApikey')).toBe('apiKey');
    expect(apiKey.match('apiSecretKey')).toBeUndefined();
    expect(apiKey.match('apikeys')).toBeUndefined();
  });

  it('matches a one-word entry that the field splits into words', () => {
    const apikey = createSensitiveFieldMatcher(['apikey']);

    expect(apikey.match('apiKey')).toBe('apikey');
    expect(apikey.match('user_api_key')).toBe('apikey');
    expect(apikey.match('apiSecretKey')).toBeUndefined();
  });

  it('matches a word that the name also holds inside another word', () => {
    expect(matcher.match('footp_otp')).toBe('otp');
    expect(matcher.match('footpotp')).toBeUndefined();
  });

  it('answers with the first entry that matches', () => {
    expect(createSensitiveFieldMatcher(['code', 'otp']).match('otpCode')).toBe('code');
  });

  it('answers quickly for very long names and entries', () => {
    expect(matcher.match('A'.repeat(50_000))).toBeUndefined();
    expect(matcher.match(`${'word_'.repeat(10_000)}otp`)).toBe('otp');
    expect(createSensitiveFieldMatcher(['a'.repeat(64_000)]).match('a'.repeat(128_000))).toBeUndefined();
    expect(createSensitiveFieldMatcher(['aab']).match('a_aaab_aab')).toBe('aab');
  });

  it('matches nothing with an empty list', () => {
    expect(createSensitiveFieldMatcher([]).match('otp')).toBeUndefined();
  });
});

describe('findSensitiveFields', () => {
  const matcher = createSensitiveFieldMatcher(['otp', 'token']);

  it('finds matching keys at any depth', () => {
    expect(findSensitiveFields({ otp: '482913', user: { resetToken: 'abc', name: 'Maria' } }, matcher)).toEqual([
      { path: ['otp'], word: 'otp' },
      { path: ['user', 'resetToken'], word: 'token' },
    ]);
  });

  it('finds keys inside arrays', () => {
    expect(findSensitiveFields({ codes: [{ otp: '1' }, { label: 'x' }, { otp: '2' }] }, matcher)).toEqual([
      { path: ['codes', 0, 'otp'], word: 'otp' },
      { path: ['codes', 2, 'otp'], word: 'otp' },
    ]);
  });

  it('finds keys inside strings that hold JSON, and marks where the string was parsed', () => {
    const raw = JSON.stringify({ request: { body: { otp: '482913' } } });

    expect(findSensitiveFields({ raw }, matcher)).toEqual([
      { path: ['raw', { json: true }, 'request', 'body', 'otp'], word: 'otp' },
    ]);
    expect(findSensitiveFields(JSON.stringify([{ token: 'abc' }]), matcher)).toEqual([
      { path: [{ json: true }, 0, 'token'], word: 'token' },
    ]);
  });

  it('never checks values', () => {
    expect(findSensitiveFields({ message: 'your otp is 4829', tags: ['otp', 'token'] }, matcher)).toEqual([]);
    expect(findSensitiveFields('otp', matcher)).toEqual([]);
    expect(findSensitiveFields('{not json', matcher)).toEqual([]);
  });

  it("doesn't look inside the value of a matching key", () => {
    expect(findSensitiveFields({ otp: { token: 'abc' } }, matcher)).toEqual([{ path: ['otp'], word: 'otp' }]);
  });

  it('finds nothing in empty or primitive values', () => {
    expect(findSensitiveFields(undefined, matcher)).toEqual([]);
    expect(findSensitiveFields(null, matcher)).toEqual([]);
    expect(findSensitiveFields(42, matcher)).toEqual([]);
    expect(findSensitiveFields({}, matcher)).toEqual([]);
  });
});

describe('findSensitiveFieldInPath', () => {
  const matcher = createSensitiveFieldMatcher(['otp', 'token']);

  it('matches the property itself', () => {
    expect(findSensitiveFieldInPath(['otpCode'], matcher)).toEqual({ path: ['otpCode'], word: 'otp' });
    expect(findSensitiveFieldInPath(['user', 'resetToken'], matcher)).toEqual({
      path: ['user', 'resetToken'],
      word: 'token',
    });
  });

  it('matches the first parent along the path, since a matching key holds only sensitive values', () => {
    expect(findSensitiveFieldInPath(['otp', 'code'], matcher)).toEqual({ path: ['otp'], word: 'otp' });
    expect(findSensitiveFieldInPath(['otp', 'resetToken'], matcher)).toEqual({ path: ['otp'], word: 'otp' });
    expect(findSensitiveFieldInPath(['auth', 'tokens', 'otp'], matcher)).toEqual({
      path: ['auth', 'tokens', 'otp'],
      word: 'otp',
    });
  });

  it('skips array indexes and the points where JSON was parsed, which have no name', () => {
    expect(findSensitiveFieldInPath(['codes', 0, 'otp'], matcher)).toEqual({ path: ['codes', 0, 'otp'], word: 'otp' });
    expect(findSensitiveFieldInPath(['raw', { json: true }, 'token'], matcher)).toEqual({
      path: ['raw', { json: true }, 'token'],
      word: 'token',
    });
  });

  it('matches nothing when no key along the path matches, or the path is empty', () => {
    expect(findSensitiveFieldInPath(['user', 'name'], matcher)).toBeUndefined();
    expect(findSensitiveFieldInPath(['footprint'], matcher)).toBeUndefined();
    expect(findSensitiveFieldInPath([], matcher)).toBeUndefined();
    expect(findSensitiveFieldInPath(['otp'], createSensitiveFieldMatcher([]))).toBeUndefined();
  });

  it('agrees with findSensitiveFields on every value in a payload', () => {
    const payload = {
      otp: { code: '1', expiry: 2 },
      user: { name: 'Maria', resetToken: 'abc', addresses: [{ city: 'Lisbon', otp: '3' }] },
      raw: JSON.stringify({ request: { token: 'x', id: 4 } }),
    };
    const leaves: SensitiveFieldPathSegment[][] = [
      ['otp', 'code'],
      ['otp', 'expiry'],
      ['user', 'name'],
      ['user', 'resetToken'],
      ['user', 'addresses', 0, 'city'],
      ['user', 'addresses', 0, 'otp'],
      ['raw', { json: true }, 'request', 'token'],
      ['raw', { json: true }, 'request', 'id'],
    ];
    const found = findSensitiveFields(payload, matcher);

    for (const leaf of leaves) {
      const inPath = findSensitiveFieldInPath(leaf, matcher);
      const covering = found.find((match) => match.path.every((segment, index) => isEqual(segment, leaf[index])));

      expect(inPath).toEqual(covering);
    }
  });
});
