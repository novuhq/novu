import { DATA_CLASS_REGISTRY, type DataClassEnum, type DataPrivacyHideOption } from './data-class';
import type { DataPrivacySettings } from './data-privacy-settings';
import type { SensitiveFieldPathSegment } from './sensitive-field-matcher';

/** What a value hidden by Hide reads as in an API response. Its key always stays. */
export const HIDDEN_VALUE = '••••••';

/** Why a search by a hidden value is refused, naming the ID that still searches: the API's 403 and the dashboard's locked filters. */
export const HIDDEN_SEARCH_MESSAGE = 'Hidden values can’t be searched. Search by subscriber ID.';

/** The same refusal where conversations search by their ID. */
export const HIDDEN_CONVERSATION_SEARCH_MESSAGE = 'Hidden values can’t be searched. Search by conversation ID.';

/** A value Filter replaced, with the sensitive field entry its key matched. */
export type RedactionFilteredField = { path: string; word: string };

/**
 * What changed in a response item before it reached the caller, as paths from the item's root (see
 * `formatRedactionPath`). Present only when something was hidden or filtered.
 */
export type RedactionNote = {
  /** Single values Hide replaced with `HIDDEN_VALUE`. */
  hidden: string[];
  /** Objects, arrays and JSON strings Hide hid whole: every value inside reads `HIDDEN_VALUE`, the keys stay. */
  wholeBlocks: string[];
  /** Values Filter replaced before Novu kept them (NV-9894). */
  filtered: RedactionFilteredField[];
};

/** How Hide treats a data class for a caller: shown, every value hidden, or only the fields matching the word list. */
export type HideMode = 'visible' | 'all' | 'sensitive';

const PATH_SEPARATOR = '.';
const ESCAPE = '\\';
const INDEX_PATTERN = /^\d+$/;

/**
 * A path as a `RedactionNote` lists it: keys and array indexes joined with dots, a dot or backslash inside a key
 * escaped with a backslash. The marks where a string holding JSON was parsed are left out, so a value inside a JSON
 * string reads like any other (`requestBody.payload.otp`).
 */
export function formatRedactionPath(path: readonly SensitiveFieldPathSegment[]): string {
  return path
    .filter((segment): segment is string | number => typeof segment !== 'object')
    .map((segment) =>
      typeof segment === 'number' ? String(segment) : segment.replaceAll(ESCAPE, ESCAPE + ESCAPE).replaceAll('.', '\\.')
    )
    .join(PATH_SEPARATOR);
}

/** The keys and array indexes of a path `formatRedactionPath` wrote. A segment of digits reads as an index. */
export function parseRedactionPath(path: string): (string | number)[] {
  if (path === '') {
    return [];
  }

  const segments: (string | number)[] = [];
  let current = '';
  let escaped = false;

  const pushCurrent = () => {
    segments.push(INDEX_PATTERN.test(current) ? Number(current) : current);
    current = '';
  };

  for (const character of path) {
    if (escaped) {
      current += character;
      escaped = false;
    } else if (character === ESCAPE) {
      escaped = true;
    } else if (character === PATH_SEPARATOR) {
      pushCurrent();
    } else {
      current += character;
    }
  }
  pushCurrent();

  return segments;
}

/**
 * How Hide treats each data class under the organization's settings, as `DATA_CLASS_REGISTRY` maps them: a class
 * follows the option that covers it, and "Sensitive fields only" narrows only the classes it applies to (payloads and
 * step results), hiding all of any other. Context data has no option, so it stays visible, and everything is visible
 * while Hide is off.
 */
export function resolveHideModes(settings: DataPrivacySettings): Record<DataClassEnum, HideMode> {
  const { hide } = settings;
  const optionModes: Record<DataPrivacyHideOption, HideMode> = {
    payload: hide.payload === 'off' ? 'visible' : hide.payload,
    messageContent: hide.messageContent ? 'all' : 'visible',
    subscriber: hide.subscriber ? 'all' : 'visible',
  };

  const entries = Object.entries(DATA_CLASS_REGISTRY).map(([dataClass, { hiddenBy, sensitiveFieldsOnly }]) => {
    const mode = hide.enabled && hiddenBy ? optionModes[hiddenBy] : 'visible';

    return [dataClass, mode === 'sensitive' && !sensitiveFieldsOnly ? 'all' : mode];
  });

  return Object.fromEntries(entries) as Record<DataClassEnum, HideMode>;
}

/** Whether Hide hides any data class, so a caller it covers sees anything masked. */
export function hidesAnything(modes: Record<DataClassEnum, HideMode>): boolean {
  return Object.values(modes).some((mode) => mode !== 'visible');
}

/** Whether a value is one Hide replaced. */
export function isHiddenValue(value: unknown): value is typeof HIDDEN_VALUE {
  return value === HIDDEN_VALUE;
}
