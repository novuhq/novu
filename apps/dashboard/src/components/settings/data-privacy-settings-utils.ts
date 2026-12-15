import { type DataPrivacySettings, getSensitiveFieldError, getSensitiveFieldListUsers } from '@novu/shared';
import isEqual from 'lodash.isequal';

/**
 * The id of the Data privacy section in Organization settings. Link to it with
 * `${ROUTES.SETTINGS_ORGANIZATION}#${DATA_PRIVACY_SETTINGS_ANCHOR}`. Clerk's organization profile routes on hashes that
 * start with `#/`, so this one must not.
 */
export const DATA_PRIVACY_SETTINGS_ANCHOR = 'data-privacy';

/** The Data privacy guide in the docs. */
export const DATA_PRIVACY_DOCS_URL = 'https://docs.novu.co/platform/account/data-privacy';

/** Data privacy's 13px medium type: option titles, the payload select and the footer buttons. */
export const DATA_PRIVACY_LABEL_13 = 'text-[13px] font-medium leading-[1.1]';

/** Which settings read the Sensitive fields list, as they stand in the form, saved or not. */
export function getSensitiveFieldListUsage(settings: DataPrivacySettings): string {
  const { hide, filter } = getSensitiveFieldListUsers(settings);

  if (hide && filter) {
    return 'Used by Hide and Filter';
  }

  if (hide) {
    return 'Used by Hide';
  }

  return filter ? 'Used by Filter' : 'Not used';
}

/**
 * Whether the draft holds changes to save. The words count in any order, since the order doesn't change which fields
 * match: removing a word and adding it back leaves nothing to save.
 */
export function isDataPrivacyFormDirty(draft: DataPrivacySettings | null, saved: DataPrivacySettings): boolean {
  return (
    draft !== null &&
    (!isEqual(draft.hide, saved.hide) ||
      draft.filter.enabled !== saved.filter.enabled ||
      !hasSameWords(draft.sensitiveFields, saved.sensitiveFields))
  );
}

function hasSameWords(words: readonly string[], others: readonly string[]): boolean {
  const otherWords = new Set(others);

  return words.length === others.length && words.every((word) => otherWords.has(word));
}

/**
 * The settings the form shows: the draft once something changed, the saved settings before, with Filter as its open
 * confirmation would set it.
 */
export function getDataPrivacyForm({
  saved,
  draft,
  pendingFilter,
}: {
  saved: DataPrivacySettings;
  draft: DataPrivacySettings | null;
  pendingFilter: boolean | null;
}): DataPrivacySettings {
  const form = draft ?? saved;

  return pendingFilter === null ? form : { ...form, filter: { enabled: pendingFilter } };
}

/** Why the word typed can't be added, shown as it's typed; nothing while the input is empty. */
export function getNewSensitiveFieldError(word: string, list: readonly string[]): string | undefined {
  return word === '' ? undefined : getSensitiveFieldError(word, list);
}
