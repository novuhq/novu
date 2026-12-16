import { BadRequestException } from '@nestjs/common';
import { formatRedactionPath, HIDDEN_VALUE, isHiddenValue } from '@novu/shared';
import type { RedactableValue } from './redactor';

export type HiddenValuesRestoration<T> = {
  /** The incoming value with each `••••••` replaced by the stored value at the same path. */
  value: T;
  /** Paths of the `••••••` values with nothing stored at the same path, so nothing to restore. */
  unresolvedPaths: string[];
};

/**
 * Whether a request body holds a `••••••` a restricted caller got back from a response, at any depth: a value, or
 * part of a string such as a JSON string or a URL that was partly masked.
 */
export function containsHiddenValue(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.includes(HIDDEN_VALUE);
  }

  if (value === null || typeof value !== 'object') {
    return false;
  }

  return Object.values(value).some(containsHiddenValue);
}

/**
 * Puts the stored values back where a restricted caller sent `••••••`, so saving a form they only saw masked keeps
 * the real values. A `••••••` with no stored value at its path (`null` included) stays and is reported, for
 * `assertHiddenValuesRestored` to refuse, as is a string that holds a `••••••` among other text, which can't be
 * restored without overwriting what the caller changed. The incoming value is copied, never changed.
 */
export function restoreHiddenValues<T extends RedactableValue>(
  incoming: T,
  stored: RedactableValue
): HiddenValuesRestoration<T> {
  const unresolvedPaths: string[] = [];
  const value = restore(incoming, stored, [], unresolvedPaths) as T;

  return { value, unresolvedPaths };
}

/** The restored value, or a 400 naming the hidden values that couldn't be restored. */
export function assertHiddenValuesRestored<T>({ value, unresolvedPaths }: HiddenValuesRestoration<T>): T {
  if (unresolvedPaths.length > 0) {
    throw new BadRequestException(
      `Hidden values can't be saved: ${unresolvedPaths.join(', ')}. Leave hidden fields out.`
    );
  }

  return value;
}

function restore(
  incoming: RedactableValue,
  stored: RedactableValue,
  path: (string | number)[],
  unresolved: string[]
): RedactableValue {
  if (isHiddenValue(incoming) && stored !== null && stored !== undefined) {
    return stored;
  }

  if (typeof incoming === 'string' && incoming.includes(HIDDEN_VALUE)) {
    unresolved.push(formatRedactionPath(path));

    return incoming;
  }

  if (incoming === null || typeof incoming !== 'object' || !containsHiddenValue(incoming)) {
    return incoming;
  }

  const storedFields = (stored !== null && typeof stored === 'object' ? stored : {}) as Record<string, RedactableValue>;

  if (Array.isArray(incoming)) {
    return incoming.map((element, index) => restore(element, storedFields[index], [...path, index], unresolved));
  }

  const copy = Object.create(Object.getPrototypeOf(incoming));
  for (const [key, field] of Object.entries(incoming)) {
    Object.defineProperty(copy, key, {
      value: restore(field, storedFields[key], [...path, key], unresolved),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  return copy;
}
