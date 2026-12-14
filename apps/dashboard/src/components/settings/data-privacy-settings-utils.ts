import {
  type DataPrivacySettings,
  getSensitiveFieldError,
  isSensitiveFieldListInUse,
  MAX_SENSITIVE_FIELDS,
} from '@novu/shared';
import isEqual from 'lodash.isequal';

/** What the form edits before Save changes. Filter saves through its own confirmation, so it never waits in a draft. */
export type DataPrivacyDraft = Pick<DataPrivacySettings, 'hide' | 'sensitiveFields'>;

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
  if (!isSensitiveFieldListInUse(settings)) {
    return 'Not in use';
  }

  return settings.filter.enabled ? 'Filtered for everyone' : 'Hidden for authors and viewers';
}

/**
 * Whether the draft holds changes to save. The words count in any order, since the order doesn't change which fields
 * match: removing a word and adding it back leaves nothing to save.
 */
export function isDataPrivacyFormDirty(draft: DataPrivacyDraft | null, saved: DataPrivacySettings): boolean {
  return (
    draft !== null && (!isEqual(draft.hide, saved.hide) || !hasSameWords(draft.sensitiveFields, saved.sensitiveFields))
  );
}

function hasSameWords(words: readonly string[], others: readonly string[]): boolean {
  const otherWords = new Set(others);

  return words.length === others.length && words.every((word) => otherWords.has(word));
}

/**
 * The settings the form shows, and the ones a save sends: Hide and the words from the draft, Filter from its open
 * confirmation, the saved settings for the rest. Only the settings, never what the read alone carries.
 */
export function getDataPrivacyForm({
  saved,
  draft,
  pendingFilter,
}: {
  saved: DataPrivacySettings;
  draft: DataPrivacyDraft | null;
  pendingFilter: boolean | null;
}): DataPrivacySettings {
  return {
    hide: draft?.hide ?? saved.hide,
    filter: { enabled: pendingFilter ?? saved.filter.enabled },
    sensitiveFields: draft?.sensitiveFields ?? saved.sensitiveFields,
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
