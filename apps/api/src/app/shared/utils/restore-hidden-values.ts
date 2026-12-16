import { BadRequestException } from '@nestjs/common';
import {
  assertHiddenValuesRestored,
  containsHiddenValue,
  type RedactableValue,
  type RedactionRequest,
  restoreHiddenValues,
} from '@novu/application-generic';
import { isHiddenValue } from '@novu/shared';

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

/** A create holds nothing to restore a `••••••` from, so a restricted caller's create with one is refused with a 400. */
export function assertNoHiddenValues(request: RedactionRequest, body: RedactableValue): void {
  if (sentHiddenValues(request, body)) {
    assertHiddenValuesRestored(restoreHiddenValues(body, undefined));
  }
}

/**
 * The body a restricted caller saves, with each `••••••` they sent back replaced by the stored value, so saving what
 * they only saw masked keeps the real values. A `••••••` with nothing stored behind it is a 400. The stored record is
 * read only when there's a `••••••` to restore.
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

/** Every value inside is `••••••`, as the response showed it; `null` and missing values change nothing. */
function isHiddenWhole(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }

  return typeof value === 'object' ? Object.values(value).every(isHiddenWhole) : isHiddenValue(value);
}
