const INDEX_KEY_REGEX = /^\d+$/;

type QueryListItem = string | number | boolean | object;

/**
 * A list query param after normalization. A keyed object that is not a list is passed through as is, for
 * `@IsArray()` to reject.
 */
export type ParsedQueryList = QueryListItem[] | Record<string, unknown> | undefined;

function isPresent(item: unknown): item is QueryListItem {
  return item !== undefined && item !== null;
}

function isIndexKeyedObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const keys = Object.keys(value);

  return keys.length > 0 && keys.every((key) => INDEX_KEY_REGEX.test(key));
}

/**
 * Normalize a list-like query param (`?ids=a&ids=b`, `?ids[]=a`, `?ids=a`) into an array.
 *
 * Express's extended query parser (`qs`) caps arrays at 20 items (`arrayLimit`). Above that, or for sparse
 * indices, it returns an index-keyed object (`{ '0': 'a', '1': 'b', ... }`) instead of an array. Such objects are
 * turned back into the list they would have been below the limit. Any other object is returned unchanged so that
 * validation (`@IsArray()`) rejects it instead of it reaching a database query.
 */
export function parseQueryList(value: unknown): ParsedQueryList {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  if (Array.isArray(value)) {
    return value.filter(isPresent);
  }

  if (isIndexKeyedObject(value)) {
    return Object.keys(value)
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => value[key])
      .filter(isPresent);
  }

  if (typeof value === 'object') {
    return value as Record<string, unknown>;
  }

  return isPresent(value) ? [value] : undefined;
}
