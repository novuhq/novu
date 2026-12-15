import { type DataPrivacySettings, getSensitiveFieldError } from '@novu/shared';
import isEqual from 'lodash.isequal';

/**
 * The id of the Data privacy section in Organization settings. Link to it with
 * `${ROUTES.SETTINGS_ORGANIZATION}#${DATA_PRIVACY_SETTINGS_ANCHOR}`. Clerk's organization profile routes on hashes that
 * start with `#/`, so this one must not.
 */
export const DATA_PRIVACY_SETTINGS_ANCHOR = 'data-privacy';

/** The Data privacy guide in the docs. */
export const DATA_PRIVACY_DOCS_URL = 'https://docs.novu.co/platform/account/data-privacy';

/** Which settings read the Sensitive fields list, as they stand in the form, saved or not. */
export function getSensitiveFieldListUsage(settings: DataPrivacySettings): string {
  const isUsedByHide = settings.hide.enabled && settings.hide.payload === 'sensitive';
  const isUsedByFilter = settings.filter.enabled;

  if (isUsedByHide && isUsedByFilter) {
    return 'Used by Hide and Filter';
  }

  if (isUsedByHide) {
    return 'Used by Hide';
  }

  return isUsedByFilter ? 'Used by Filter' : 'Not used';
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

export type NewSensitiveFieldHint = { type: 'error'; message: string } | { type: 'filter' };

/**
 * What the input shows over a word as it's typed: why it can't be added, or, while Filter is on, that matching values
 * will be filtered. Nothing while the input is empty.
 */
export function getNewSensitiveFieldHint(
  word: string,
  list: readonly string[],
  { isFilterOn }: { isFilterOn: boolean }
): NewSensitiveFieldHint | undefined {
  if (word === '') {
    return undefined;
  }

  const message = getSensitiveFieldError(word, list);

  if (message) {
    return { type: 'error', message };
  }

  return isFilterOn ? { type: 'filter' } : undefined;
}
