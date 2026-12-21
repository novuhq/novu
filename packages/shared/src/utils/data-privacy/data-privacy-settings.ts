import type {
  DataPrivacyPayloadMode,
  IOrganizationDataPrivacySettings,
} from '../../entities/organization/organization.interface';

/** The words an organization's list holds until an Owner or Admin saves one. */
export const DEFAULT_SENSITIVE_FIELDS = [
  'secret',
  'token',
  'apiKey',
  'otp',
  'passcode',
  'sensitive',
  'password',
] as const;

export const MAX_SENSITIVE_FIELDS = 50;

const SENSITIVE_FIELD_PATTERN = /^[A-Za-z0-9]+$/;

const INVALID_WORD_MESSAGE = 'Use letters and numbers only, no spaces.';
const LIST_FULL_MESSAGE = `You can add up to ${MAX_SENSITIVE_FIELDS} words. Remove one to add another.`;

/** The organization's Data privacy settings with every value resolved. */
export type DataPrivacySettings = {
  hide: {
    enabled: boolean;
    payload: DataPrivacyPayloadMode;
    messageContent: boolean;
    subscriber: boolean;
  };
  filter: {
    enabled: boolean;
  };
  sensitiveFields: string[];
};

/**
 * The organization's Data privacy settings. Both settings are off until an Owner or Admin turns them on. Hide starts
 * with all three of its options checked, so turning it on hides everything until they're narrowed. The word list holds
 * the default words until it's saved.
 */
export function resolveDataPrivacySettings(
  settings: IOrganizationDataPrivacySettings | null | undefined
): DataPrivacySettings {
  return {
    hide: {
      enabled: settings?.hide?.enabled ?? false,
      payload: settings?.hide?.payload ?? 'all',
      messageContent: settings?.hide?.messageContent ?? true,
      subscriber: settings?.hide?.subscriber ?? true,
    },
    filter: {
      enabled: settings?.filter?.enabled ?? false,
    },
    sensitiveFields: settings?.sensitiveFields ? [...settings.sensitiveFields] : [...DEFAULT_SENSITIVE_FIELDS],
  };
}

/** Which settings read the word list: Hide only on payloads with "Sensitive fields only", Filter whenever it's on. */
export function getSensitiveFieldListUsers(settings: DataPrivacySettings): { hide: boolean; filter: boolean } {
  return {
    hide: settings.hide.enabled && settings.hide.payload === 'sensitive',
    filter: settings.filter.enabled,
  };
}

/** Whether a setting reads the word list. */
export function isSensitiveFieldListInUse(settings: DataPrivacySettings): boolean {
  const { hide, filter } = getSensitiveFieldListUsers(settings);

  return hide || filter;
}

/** Why a word can't be added to the list, in the words the Data privacy settings show, or undefined when it can. */
export function getSensitiveFieldError(word: string, list: readonly string[]): string | undefined {
  if (!SENSITIVE_FIELD_PATTERN.test(word)) {
    return INVALID_WORD_MESSAGE;
  }

  if (list.some((entry) => entry.toLowerCase() === word.toLowerCase())) {
    return `${word} is already in the list.`;
  }

  return getSensitiveFieldListFullError(list);
}

/** Why no word can be added to the list, or undefined while it has room. */
export function getSensitiveFieldListFullError(list: readonly string[]): string | undefined {
  return list.length >= MAX_SENSITIVE_FIELDS ? LIST_FULL_MESSAGE : undefined;
}

/** Why a whole word list can't be saved, naming the first word at fault, or undefined when it can. */
export function validateSensitiveFields(words: readonly string[]): string | undefined {
  if (words.length > MAX_SENSITIVE_FIELDS) {
    return LIST_FULL_MESSAGE;
  }

  for (const [index, word] of words.entries()) {
    if (!SENSITIVE_FIELD_PATTERN.test(word)) {
      return `"${word}": use letters and numbers only, no spaces.`;
    }

    const error = getSensitiveFieldError(word, words.slice(0, index));

    if (error) {
      return error;
    }
  }

  return undefined;
}
