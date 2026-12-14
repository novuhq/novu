import { type DataPrivacySettings, MAX_SENSITIVE_FIELDS, resolveDataPrivacySettings } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  DATA_PRIVACY_SETTINGS_ANCHOR,
  getAddSensitiveFieldDisabledReason,
  getDataPrivacySettingsChanges,
  getNewSensitiveFieldError,
  getSensitiveFieldListBadge,
  isDataPrivacyFormDirty,
} from './data-privacy-settings-utils';

function settingsWith(changes: {
  hide?: Partial<DataPrivacySettings['hide']>;
  filter?: Partial<DataPrivacySettings['filter']>;
  sensitiveFields?: string[];
}): DataPrivacySettings {
  const defaults = resolveDataPrivacySettings(undefined);

  return {
    hide: { ...defaults.hide, ...changes.hide },
    filter: { ...defaults.filter, ...changes.filter },
    sensitiveFields: changes.sensitiveFields ?? defaults.sensitiveFields,
  };
}

describe('DATA_PRIVACY_SETTINGS_ANCHOR', () => {
  it('is not a Clerk route, so the organization profile keeps its general page', () => {
    expect(DATA_PRIVACY_SETTINGS_ANCHOR.startsWith('/')).toBe(false);
  });
});

describe('getSensitiveFieldListBadge', () => {
  it('says the list is not in use while both settings are off', () => {
    expect(getSensitiveFieldListBadge(settingsWith({}))).toBe('Not in use');
  });

  it('says the list is not in use while Hide covers every payload field', () => {
    expect(getSensitiveFieldListBadge(settingsWith({ hide: { enabled: true, payload: 'all' } }))).toBe('Not in use');
  });

  it('says the list is not in use while Hide is off, even with "Sensitive fields only" kept', () => {
    expect(getSensitiveFieldListBadge(settingsWith({ hide: { enabled: false, payload: 'sensitive' } }))).toBe(
      'Not in use'
    );
  });

  it('says matching fields are hidden while Hide is on with "Sensitive fields only"', () => {
    expect(getSensitiveFieldListBadge(settingsWith({ hide: { enabled: true, payload: 'sensitive' } }))).toBe(
      'Hidden for authors and viewers'
    );
  });

  it('says matching fields are filtered while Filter is on', () => {
    expect(getSensitiveFieldListBadge(settingsWith({ filter: { enabled: true } }))).toBe('Filtered for everyone');
  });

  it('says filtered when both use the list, since filtered values are gone for everyone', () => {
    expect(
      getSensitiveFieldListBadge(
        settingsWith({ hide: { enabled: true, payload: 'sensitive' }, filter: { enabled: true } })
      )
    ).toBe('Filtered for everyone');
  });
});

describe('isDataPrivacyFormDirty', () => {
  const saved = settingsWith({ hide: { enabled: true, payload: 'sensitive' }, sensitiveFields: ['otp', 'token'] });

  it('is clean while the form holds the saved settings', () => {
    expect(isDataPrivacyFormDirty(settingsWith({ ...saved }), saved)).toBe(false);
  });

  it('is dirty once a Hide option changes', () => {
    expect(isDataPrivacyFormDirty({ ...saved, hide: { ...saved.hide, enabled: false } }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...saved, hide: { ...saved.hide, payload: 'all' } }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...saved, hide: { ...saved.hide, messageContent: false } }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...saved, hide: { ...saved.hide, subscriber: false } }, saved)).toBe(true);
  });

  it('is dirty once Filter changes', () => {
    expect(isDataPrivacyFormDirty({ ...saved, filter: { enabled: true } }, saved)).toBe(true);
  });

  it('is dirty once a word is added or removed', () => {
    expect(isDataPrivacyFormDirty({ ...saved, sensitiveFields: ['otp', 'token', 'pin'] }, saved)).toBe(true);
    expect(isDataPrivacyFormDirty({ ...saved, sensitiveFields: ['otp'] }, saved)).toBe(true);
  });

  it("is clean when a word is removed and added back, since the order doesn't change which fields match", () => {
    expect(isDataPrivacyFormDirty({ ...saved, sensitiveFields: ['token', 'otp'] }, saved)).toBe(false);
  });

  it('is dirty when a word only changes case, since the list shows it as typed', () => {
    expect(isDataPrivacyFormDirty({ ...saved, sensitiveFields: ['OTP', 'token'] }, saved)).toBe(true);
  });
});

describe('getDataPrivacySettingsChanges', () => {
  const form = settingsWith({
    hide: { enabled: true, payload: 'sensitive', messageContent: false },
    filter: { enabled: true },
    sensitiveFields: ['otp', 'pin'],
  });

  it('sends Hide, Filter and the word list together, as the form holds them', () => {
    expect(getDataPrivacySettingsChanges(form)).toEqual({
      hide: { enabled: true, payload: 'sensitive', messageContent: false, subscriber: true },
      filter: { enabled: true },
      sensitiveFields: ['otp', 'pin'],
    });
  });

  it("leaves out what only the read carries, which the API doesn't take", () => {
    const read = {
      ...form,
      updatedBy: { _userId: 'user-1', name: 'Dima' },
      updatedAt: '2026-12-14',
      isRbacEnabled: true,
    };

    expect(Object.keys(getDataPrivacySettingsChanges(read)).sort()).toEqual(['filter', 'hide', 'sensitiveFields']);
  });
});

const FULL_LIST = Array.from({ length: MAX_SENSITIVE_FIELDS }, (_, index) => `word${index}`);
const LIST_FULL = 'You can add up to 50 words. Remove one to add another.';

describe('getNewSensitiveFieldError', () => {
  it('says nothing while the input is empty', () => {
    expect(getNewSensitiveFieldError('', ['otp'])).toBeUndefined();
  });

  it('accepts a new word', () => {
    expect(getNewSensitiveFieldError('pin', ['otp'])).toBeUndefined();
  });

  it('names a word already in the list, whatever its case', () => {
    expect(getNewSensitiveFieldError('otp', ['otp'])).toBe('otp is already in the list.');
    expect(getNewSensitiveFieldError('OTP', ['otp'])).toBe('OTP is already in the list.');
  });

  it('refuses spaces and anything other than letters and numbers', () => {
    expect(getNewSensitiveFieldError('card number', ['otp'])).toBe('Use letters and numbers only, no spaces.');
    expect(getNewSensitiveFieldError('user_otp', ['otp'])).toBe('Use letters and numbers only, no spaces.');
  });

  it('refuses a new word once the list is full', () => {
    expect(getNewSensitiveFieldError('pin', FULL_LIST)).toBe(LIST_FULL);
  });
});

describe('getAddSensitiveFieldDisabledReason', () => {
  it('lets members add a word below the cap', () => {
    expect(getAddSensitiveFieldDisabledReason(FULL_LIST.slice(1))).toBeUndefined();
  });

  it('says why Add is off at the cap', () => {
    expect(getAddSensitiveFieldDisabledReason(FULL_LIST)).toBe(LIST_FULL);
  });
});
