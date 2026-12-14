import { MAX_SENSITIVE_FIELDS, resolveDataPrivacySettings } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  DATA_PRIVACY_SETTINGS_ANCHOR,
  getAddSensitiveFieldDisabledReason,
  getDataPrivacyForm,
  getNewSensitiveFieldError,
  getSensitiveFieldListBadge,
  isDataPrivacyFormDirty,
} from './data-privacy-settings-utils';

describe('DATA_PRIVACY_SETTINGS_ANCHOR', () => {
  it('is not a Clerk route, so the organization profile keeps its general page', () => {
    expect(DATA_PRIVACY_SETTINGS_ANCHOR.startsWith('/')).toBe(false);
  });
});

describe('getSensitiveFieldListBadge', () => {
  it('says the list is not in use while no setting reads it', () => {
    expect(getSensitiveFieldListBadge(resolveDataPrivacySettings({}))).toBe('Not in use');
    expect(getSensitiveFieldListBadge(resolveDataPrivacySettings({ hide: { enabled: true, payload: 'all' } }))).toBe(
      'Not in use'
    );
  });

  it('says matching fields are hidden while Hide is on with "Sensitive fields only"', () => {
    expect(
      getSensitiveFieldListBadge(resolveDataPrivacySettings({ hide: { enabled: true, payload: 'sensitive' } }))
    ).toBe('Hidden for authors and viewers');
  });

  it('says matching fields are filtered while Filter is on', () => {
    expect(getSensitiveFieldListBadge(resolveDataPrivacySettings({ filter: { enabled: true } }))).toBe(
      'Filtered for everyone'
    );
  });

  it('says filtered when both use the list, since filtered values are gone for everyone', () => {
    expect(
      getSensitiveFieldListBadge(
        resolveDataPrivacySettings({ hide: { enabled: true, payload: 'sensitive' }, filter: { enabled: true } })
      )
    ).toBe('Filtered for everyone');
  });
});

describe('isDataPrivacyFormDirty', () => {
  const saved = resolveDataPrivacySettings({
    hide: { enabled: true, payload: 'sensitive' },
    sensitiveFields: ['otp', 'token'],
  });
  const draft = { hide: saved.hide, sensitiveFields: saved.sensitiveFields };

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
  const saved = {
    ...resolveDataPrivacySettings({ filter: { enabled: true } }),
    updatedBy: { _userId: 'user-1', name: 'Dima' },
    updatedAt: '2026-12-14T10:00:00.000Z',
    isRbacEnabled: true,
  };
  const draft = {
    hide: { enabled: true, payload: 'sensitive' as const, messageContent: false, subscriber: true },
    sensitiveFields: ['otp', 'pin'],
  };

  it('shows the saved settings without a draft or a Filter change, and nothing the read alone carries', () => {
    expect(getDataPrivacyForm({ saved, draft: null, pendingFilter: null })).toEqual(resolveDataPrivacySettings(saved));
  });

  it('takes Hide and the words from the draft, and Filter from its open confirmation', () => {
    expect(getDataPrivacyForm({ saved, draft, pendingFilter: false })).toEqual({
      hide: draft.hide,
      filter: { enabled: false },
      sensitiveFields: ['otp', 'pin'],
    });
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
