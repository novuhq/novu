import { isHiddenValue } from '@novu/shared';
import type { ErrorObject } from 'ajv';

/** Whether an Ajv error's `instancePath` (a JSON pointer such as `/data/plan`) points at a hidden value. */
function isHiddenAtPointer(data: unknown, pointer: string): boolean {
  const value = pointer
    .split('/')
    .slice(1)
    .reduce<unknown>((node, token) => {
      if (node === null || typeof node !== 'object') return undefined;

      return (node as Record<string, unknown>)[token.replace(/~1/g, '/').replace(/~0/g, '~')];
    }, data);

  return isHiddenValue(value);
}

/**
 * The schema errors left once hidden values are set aside. A hidden value stands in for one the member can't see, such
 * as a subscriber's custom data object shown as `••••••`, so it isn't checked against the schema.
 */
export function visibleSchemaErrors(errors: ErrorObject[] | null | undefined, data: unknown): ErrorObject[] {
  return (errors ?? []).filter((error) => !isHiddenAtPointer(data, error.instancePath));
}
