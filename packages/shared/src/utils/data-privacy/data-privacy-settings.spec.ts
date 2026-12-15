import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SENSITIVE_FIELDS,
  getSensitiveFieldError,
  getSensitiveFieldListFullError,
  getSensitiveFieldListUsers,
  isSensitiveFieldListInUse,
  MAX_SENSITIVE_FIELDS,
  resolveDataPrivacySettings,
  validateSensitiveFields,
} from './data-privacy-settings';

describe('resolveDataPrivacySettings', () => {
  it('keeps both settings off with the default words for an organization that never saved', () => {
    const settings = resolveDataPrivacySettings(undefined);

    expect(settings).toEqual({
      hide: { enabled: false, payload: 'all', messageContent: true, subscriber: true },
      filter: { enabled: false },
      sensitiveFields: ['secret', 'token', 'apiKey', 'otp', 'passcode', 'sensitive', 'password'],
    });
    expect(resolveDataPrivacySettings(null)).toEqual(settings);
    expect(resolveDataPrivacySettings({})).toEqual(settings);
  });

  it('keeps what was saved, including an empty word list', () => {
    expect(
      resolveDataPrivacySettings({
        hide: { enabled: true, payload: 'sensitive', messageContent: false, subscriber: true },
        filter: { enabled: true },
        sensitiveFields: [],
      })
    ).toEqual({
      hide: { enabled: true, payload: 'sensitive', messageContent: false, subscriber: true },
      filter: { enabled: true },
      sensitiveFields: [],
    });
  });

  it('returns only the settings, not who saved them', () => {
    const settings = resolveDataPrivacySettings({
      filter: { enabled: true },
      updatedBy: { _userId: 'user', name: 'Ada' },
      updatedAt: '2026-12-14T00:00:00.000Z',
    });

    expect(settings).not.toHaveProperty('updatedBy');
    expect(settings).not.toHaveProperty('updatedAt');
  });

  it("doesn't share the default list between calls", () => {
    resolveDataPrivacySettings(undefined).sensitiveFields.push('code');

    expect(resolveDataPrivacySettings(undefined).sensitiveFields).toEqual([...DEFAULT_SENSITIVE_FIELDS]);
  });
});

describe('getSensitiveFieldListUsers', () => {
  const off = resolveDataPrivacySettings(undefined);
  const hideSensitive = { ...off.hide, enabled: true, payload: 'sensitive' as const };

  it('names neither while both settings are off', () => {
    expect(getSensitiveFieldListUsers(off)).toEqual({ hide: false, filter: false });
  });

  it('names Hide only while it covers sensitive fields only', () => {
    expect(getSensitiveFieldListUsers({ ...off, hide: hideSensitive })).toEqual({ hide: true, filter: false });
    expect(getSensitiveFieldListUsers({ ...off, hide: { ...off.hide, enabled: true, payload: 'all' } })).toEqual({
      hide: false,
      filter: false,
    });
    expect(getSensitiveFieldListUsers({ ...off, hide: { ...off.hide, enabled: true, payload: 'off' } })).toEqual({
      hide: false,
      filter: false,
    });
    expect(getSensitiveFieldListUsers({ ...off, hide: { ...hideSensitive, enabled: false } })).toEqual({
      hide: false,
      filter: false,
    });
  });

  it('names Filter whenever it is on, whatever Hide covers', () => {
    expect(getSensitiveFieldListUsers({ ...off, filter: { enabled: true } })).toEqual({ hide: false, filter: true });
    expect(
      getSensitiveFieldListUsers({
        ...off,
        hide: { ...off.hide, enabled: true, payload: 'all' },
        filter: { enabled: true },
      })
    ).toEqual({ hide: false, filter: true });
  });

  it('names both while Hide covers sensitive fields only and Filter is on', () => {
    expect(getSensitiveFieldListUsers({ ...off, hide: hideSensitive, filter: { enabled: true } })).toEqual({
      hide: true,
      filter: true,
    });
  });
});

describe('isSensitiveFieldListInUse', () => {
  const off = resolveDataPrivacySettings(undefined);

  it('is in use while Filter is on', () => {
    expect(isSensitiveFieldListInUse({ ...off, filter: { enabled: true } })).toBe(true);
  });

  it('is in use while Hide covers sensitive fields only', () => {
    expect(isSensitiveFieldListInUse({ ...off, hide: { ...off.hide, enabled: true, payload: 'sensitive' } })).toBe(
      true
    );
  });

  it('is not in use with both off, or with Hide on all fields or without payloads', () => {
    expect(isSensitiveFieldListInUse(off)).toBe(false);
    expect(isSensitiveFieldListInUse({ ...off, hide: { ...off.hide, enabled: true, payload: 'all' } })).toBe(false);
    expect(isSensitiveFieldListInUse({ ...off, hide: { ...off.hide, enabled: true, payload: 'off' } })).toBe(false);
    expect(isSensitiveFieldListInUse({ ...off, hide: { ...off.hide, enabled: false, payload: 'sensitive' } })).toBe(
      false
    );
  });
});

describe('getSensitiveFieldError', () => {
  it('accepts letters and numbers', () => {
    expect(getSensitiveFieldError('verificationCode2', ['otp'])).toBeUndefined();
  });

  it('refuses spaces, symbols and an empty word', () => {
    expect(getSensitiveFieldError('reset token', [])).toBe('Use letters and numbers only, no spaces.');
    expect(getSensitiveFieldError('reset_token', [])).toBe('Use letters and numbers only, no spaces.');
    expect(getSensitiveFieldError('', [])).toBe('Use letters and numbers only, no spaces.');
  });

  it('refuses a word already in the list, ignoring case', () => {
    expect(getSensitiveFieldError('OTP', ['otp'])).toBe('OTP is already in the list.');
  });

  it(`refuses a word once the list holds ${MAX_SENSITIVE_FIELDS}`, () => {
    const full = Array.from({ length: MAX_SENSITIVE_FIELDS }, (_, index) => `word${index}`);

    expect(getSensitiveFieldError('otp', full)).toBe('You can add up to 50 words. Remove one to add another.');
  });
});

describe('getSensitiveFieldListFullError', () => {
  const full = Array.from({ length: MAX_SENSITIVE_FIELDS }, (_, index) => `word${index}`);

  it('says nothing while the list has room', () => {
    expect(getSensitiveFieldListFullError(full.slice(1))).toBeUndefined();
  });

  it(`says the list is full at ${MAX_SENSITIVE_FIELDS} words`, () => {
    expect(getSensitiveFieldListFullError(full)).toBe('You can add up to 50 words. Remove one to add another.');
  });
});

describe('validateSensitiveFields', () => {
  it('accepts the default words, an empty list and a full list', () => {
    expect(validateSensitiveFields([...DEFAULT_SENSITIVE_FIELDS])).toBeUndefined();
    expect(validateSensitiveFields([])).toBeUndefined();
    expect(
      validateSensitiveFields(Array.from({ length: MAX_SENSITIVE_FIELDS }, (_, index) => `word${index}`))
    ).toBeUndefined();
  });

  it('refuses a 51st word', () => {
    expect(validateSensitiveFields(Array.from({ length: 51 }, (_, index) => `word${index}`))).toBe(
      'You can add up to 50 words. Remove one to add another.'
    );
  });

  it('names the word that is invalid or repeated', () => {
    expect(validateSensitiveFields(['otp', 'reset token'])).toBe(
      '"reset token": use letters and numbers only, no spaces.'
    );
    expect(validateSensitiveFields(['otp', 'token', 'Otp'])).toBe('Otp is already in the list.');
  });
});
