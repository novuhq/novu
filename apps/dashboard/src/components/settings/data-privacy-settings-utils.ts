import { type DataPrivacySettings, getSensitiveFieldError, MAX_SENSITIVE_FIELDS } from '@novu/shared';
import type { DataPrivacySettingsChanges } from '@/api/organization';

/**
 * The id of the Data privacy section in Organization settings. Link to it with
 * `${ROUTES.SETTINGS_ORGANIZATION}#${DATA_PRIVACY_SETTINGS_ANCHOR}`. Clerk's organization profile routes on hashes that
 * start with `#/`, so this one must not.
 */
export const DATA_PRIVACY_SETTINGS_ANCHOR = 'data-privacy';

/** The Data privacy guide in the docs. */
export const DATA_PRIVACY_DOCS_URL = 'https://docs.novu.co/platform/account/data-privacy';

/**
 * What the Sensitive fields list does with the settings as they stand in the form, saved or not. Filter wins over
 * Hide: a filtered value is gone for everyone, so hiding it too changes nothing.
 */
export function getSensitiveFieldListBadge(settings: DataPrivacySettings): string {
  if (settings.filter.enabled) {
    return 'Filtered for everyone';
  }

  if (settings.hide.enabled && settings.hide.payload === 'sensitive') {
    return 'Hidden for authors and viewers';
  }

  return 'Not in use';
}

/**
 * Whether the form holds changes to save. The words count in any order, since the order doesn't change which fields
 * match: removing a word and adding it back leaves nothing to save.
 */
export function isDataPrivacyFormDirty(form: DataPrivacySettings, saved: DataPrivacySettings): boolean {
  return (
    form.hide.enabled !== saved.hide.enabled ||
    form.hide.payload !== saved.hide.payload ||
    form.hide.messageContent !== saved.hide.messageContent ||
    form.hide.subscriber !== saved.hide.subscriber ||
    form.filter.enabled !== saved.filter.enabled ||
    !hasSameWords(form.sensitiveFields, saved.sensitiveFields)
  );
}

function hasSameWords(words: readonly string[], others: readonly string[]): boolean {
  const otherWords = new Set(others);

  return words.length === others.length && words.every((word) => otherWords.has(word));
}

/** The save: Hide, Filter and the word list together, so one request stores what the form shows. */
export function getDataPrivacySettingsChanges(form: DataPrivacySettings): DataPrivacySettingsChanges {
  return {
    hide: { ...form.hide },
    filter: { ...form.filter },
    sensitiveFields: [...form.sensitiveFields],
  };
}

/** Why the word typed can't be added, shown as it's typed; nothing while the input is empty. */
export function getNewSensitiveFieldError(word: string, list: readonly string[]): string | undefined {
  return word === '' ? undefined : getSensitiveFieldError(word, list);
}

/** Why Add is off, for its tooltip, or undefined while the list has room. */
export function getAddSensitiveFieldDisabledReason(list: readonly string[]): string | undefined {
  return list.length >= MAX_SENSITIVE_FIELDS
    ? `You can add up to ${MAX_SENSITIVE_FIELDS} words. Remove one to add another.`
    : undefined;
}
