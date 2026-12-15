import { MAX_SENSITIVE_FIELDS, resolveDataPrivacySettings } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  DATA_PRIVACY_SETTINGS_ANCHOR,
  getDataPrivacyForm,
  getNewSensitiveFieldHint,
  getSensitiveFieldListUsage,
  isDataPrivacyFormDirty,
} from './data-privacy-settings-utils';

describe('DATA_PRIVACY_SETTINGS_ANCHOR', () => {
  it('is not a Clerk route, so the organization profile keeps its general page', () => {
    expect(DATA_PRIVACY_SETTINGS_ANCHOR.startsWith('/')).toBe(false);
  });
});

describe('getSensitiveFieldListUsage', () => {
  it('says the list is not used while no setting reads it', () => {
    expect(getSensitiveFieldListUsage(resolveDataPrivacySettings({}))).toBe('Not used');
    expect(getSensitiveFieldListUsage(resolveDataPrivacySettings({ hide: { enabled: true, payload: 'all' } }))).toBe(
      'Not used'
    );
    expect(getSensitiveFieldListUsage(resolveDataPrivacySettings({ hide: { enabled: true, payload: 'off' } }))).toBe(
      'Not used'
    );
    expect(
      getSensitiveFieldListUsage(resolveDataPrivacySettings({ hide: { enabled: false, payload: 'sensitive' } }))
    ).toBe('Not used');
  });

  it('names Hide while it hides "Sensitive fields only"', () => {
    expect(
      getSensitiveFieldListUsage(resolveDataPrivacySettings({ hide: { enabled: true, payload: 'sensitive' } }))
    ).toBe('Used by Hide');
  });

  it('names Filter while it is on', () => {
    expect(getSensitiveFieldListUsage(resolveDataPrivacySettings({ filter: { enabled: true } }))).toBe(
      'Used by Filter'
    );
    expect(
      getSensitiveFieldListUsage(
        resolveDataPrivacySettings({ hide: { enabled: true, payload: 'all' }, filter: { enabled: true } })
      )
    ).toBe('Used by Filter');
  });

  it('names both when both read the list', () => {
    expect(
      getSensitiveFieldListUsage(
        resolveDataPrivacySettings({ hide: { enabled: true, payload: 'sensitive' }, filter: { enabled: true } })
      )
    ).toBe('Used by Hide and Filter');
  });
});

describe('isDataPrivacyFormDirty', () => {
  const saved = resolveDataPrivacySettings({
    hide: { enabled: true, payload: 'sensitive' },
    sensitiveFields: ['otp', 'token'],
  });
  const draft = { hide: saved.hide, filter: saved.filter, sensitiveFields: saved.sensitiveFields };

  it('is clean without a draft, and with a draft that holds the saved settings', () => {
    expect(isDataPrivacyFormDirty(null, saved)).toBe(false);
    expect(isDataPrivacyFormDirty({ ...draft, hide: { ...saved.hide } }, saved)).toBe(false);
  });

  it('is dirty once a Hide option changes', () => {
    expect(isDataPrivacyFormDirty({ ...draft, hide: { ...saved.hide, enabled: false } }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...draft, hide: { ...saved.hide, payload: 'all' } }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...draft, hide: { ...saved.hide, messageContent: false } }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...draft, hide: { ...saved.hide, subscriber: false } }, saved)).toBe(true);
  });

  it('is dirty once Filter is turned on or off', () => {
    expect(isDataPrivacyFormDirty({ ...draft, filter: { enabled: true } }, saved)).toBe(true);
  });

  it('is dirty once a word is added or removed', () => {
    expect(isDataPrivacyFormDirty({ ...draft, sensitiveFields: ['otp', 'token', 'pin'] }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...draft, sensitiveFields: ['otp'] }, saved)).toBe(true);
  });

  it("is clean when a word is removed and added back, since the order doesn't change which fields match", () => {
    expect(isDataPrivacyFormDirty({ ...draft, sensitiveFields: ['token', 'otp'] }, saved)).toBe(false);
  });

  it('is dirty when a word only changes case, since the list shows it as typed', () => {
    expect(isDataPrivacyFormDirty({ ...draft, sensitiveFields: ['OTP', 'token'] }, saved)).toBe(true);
  });
});

describe('getDataPrivacyForm', () => {
  const saved = resolveDataPrivacySettings({ filter: { enabled: true } });
  const draft = {
    hide: { enabled: true, payload: 'sensitive' as const, messageContent: false, subscriber: true },
    filter: { enabled: false },
    sensitiveFields: ['otp', 'pin'],
  };

  it('shows the saved settings without a draft or a Filter change', () => {
    expect(getDataPrivacyForm({ saved, draft: null, pendingFilter: null })).toEqual(saved);
  });

  it('shows the draft once something changed', () => {
    expect(getDataPrivacyForm({ saved, draft, pendingFilter: null })).toEqual(draft);
  });

  it('shows Filter as its open confirmation would set it', () => {
    expect(getDataPrivacyForm({ saved, draft, pendingFilter: true })).toEqual({ ...draft, filter: { enabled: true } });
    expect(getDataPrivacyForm({ saved, draft: null, pendingFilter: false })).toEqual({
      ...saved,
      filter: { enabled: false },
    });
  });
});

const FULL_LIST = Array.from({ length: MAX_SENSITIVE_FIELDS }, (_, index) => `word${index}`);
const LIST_FULL = 'You can add up to 50 words. Remove one to add another.';

describe('getNewSensitiveFieldHint', () => {
  it('says nothing while the input is empty', () => {
    expect(getNewSensitiveFieldHint('', ['otp'], { isFilterOn: true })).toBeUndefined();
  });

  it('says nothing about a new word while Filter is off', () => {
    expect(getNewSensitiveFieldHint('pin', ['otp'], { isFilterOn: false })).toBeUndefined();
  });

  it('says what Filter will do with a new word while Filter is on', () => {
    expect(getNewSensitiveFieldHint('pin', ['otp'], { isFilterOn: true })).toEqual({ type: 'filter' });
  });

  it('names a word already in the list, whatever its case, instead', () => {
    expect(getNewSensitiveFieldHint('otp', ['otp'], { isFilterOn: true })).toEqual({
      type: 'error',
      message: 'otp is already in the list.',
    });
    expect(getNewSensitiveFieldHint('OTP', ['otp'], { isFilterOn: false })).toEqual({
      type: 'error',
      message: 'OTP is already in the list.',
    });
  });

  it('refuses spaces and anything other than letters and numbers', () => {
    expect(getNewSensitiveFieldHint('card number', ['otp'], { isFilterOn: true })).toEqual({
      type: 'error',
      message: 'Use letters and numbers only, no spaces.',
    });
    expect(getNewSensitiveFieldHint('user_otp', ['otp'], { isFilterOn: false })).toEqual({
      type: 'error',
      message: 'Use letters and numbers only, no spaces.',
    });
  });

  it('refuses a new word once the list is full', () => {
    expect(getNewSensitiveFieldHint('pin', FULL_LIST, { isFilterOn: true })).toEqual({
      type: 'error',
      message: LIST_FULL,
    });
  });
});
