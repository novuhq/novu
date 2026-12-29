import { BadRequestException } from '@nestjs/common';
import { formatRedactionPath, HIDDEN_VALUE, isHiddenValue, MASKED_SECRET_FILL } from '@novu/shared';
import type { RedactionRequest } from './redaction.interceptor';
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
    return holdsHiddenValue(value);
  }

  if (value === null || typeof value !== 'object') {
    return false;
  }

  return Object.values(value).some(containsHiddenValue);
}

/**
 * Whether a string holds a `••••••`. A credential's mask (`MASKED_SECRET_FILL`, a longer run of the same dots) isn't
 * one: it stands for a stored secret the route restores on its own, so its runs are skipped.
 */
function holdsHiddenValue(value: string): boolean {
  return value.split(MASKED_SECRET_FILL).join('').includes(HIDDEN_VALUE);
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

/** Where a value holds a `••••••`, each path as a 400 names it: `payload.items.0.note`. */
export function findHiddenValuePaths(value: RedactableValue): string[] {
  return restoreHiddenValues(value, undefined).unresolvedPaths;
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

/** A create holds nothing to restore a `••••••` from, so a restricted caller's create with one is refused with a 400. */
export function assertNoHiddenValues(request: RedactionRequest, body: RedactableValue): void {
  if (sentHiddenValues(request, body)) {
    assertHiddenValuesRestored(restoreHiddenValues(body, undefined));
  }
}

/**
 * The body a restricted caller saves, with each `••••••` they sent back replaced by the stored value, so saving what
 * they only saw masked keeps the real values. A `••••••` with nothing stored behind it is a 400. The stored record is
 * read only when there's a `••••••` to restore; `loadStored` reads it scoped by environment and organization.
 *
 * A credential the response hid whole (`wholeBlocks`) is kept whole or replaced whole: a stored secret kept next to a
 * new value could go somewhere new, such as a webhook's stored token to a new URL, so a block mixing both is a 400.
 */
export async function restoreHiddenValuesFrom<T extends object>(
  request: RedactionRequest,
  body: T,
  { wholeBlocks = [], loadStored }: { wholeBlocks?: (keyof T & string)[]; loadStored: () => Promise<RedactableValue> }
): Promise<T> {
  if (!sentHiddenValues(request, body)) {
    return body;
  }

  for (const key of wholeBlocks) {
    if (containsHiddenValue(body[key]) && !isHiddenWhole(body[key])) {
      throw new BadRequestException(
        `Hidden values in ${key} can't be kept next to new ones. Send all of ${key} again.`
      );
    }
  }

  return assertHiddenValuesRestored(restoreHiddenValues(body, await loadStored()));
}

/**
 * Whether a caller Hide restricts sent back a `••••••` they got from a response. The route's `@SensitiveResource`
 * resolves the caller's policy; a write without it can't tell, so it fails rather than save a `••••••` as a value.
 */
function sentHiddenValues(request: RedactionRequest, body: unknown): boolean {
  if (!request.redactionPolicy) {
    throw new Error('A write that restores hidden values needs @SensitiveResource on its route');
  }

  return request.redactionPolicy.restricted && containsHiddenValue(body);
}

/** Every value inside is `••••••`, as the response showed it; `null` and missing values change nothing. */
function isHiddenWhole(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }

  return typeof value === 'object' ? Object.values(value).every(isHiddenWhole) : isHiddenValue(value);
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

  if (typeof incoming === 'string' && holdsHiddenValue(incoming)) {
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
