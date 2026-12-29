/**
 * Marks the point in a path where a string that holds JSON was parsed to keep looking, so whoever changes the value
 * parses that string, changes it and serializes it back.
 */
export type SensitiveFieldJsonSegment = { json: true };

export type SensitiveFieldPathSegment = string | number | SensitiveFieldJsonSegment;

export type SensitiveFieldMatch = {
  /** Keys and array indexes from the root of the value to the matching key. */
  path: SensitiveFieldPathSegment[];
} & (
  | {
      /** The sensitive field entry the key matched. */
      word: string;
      tooDeep?: undefined;
    }
  | {
      /** No key matched, so there is no entry. */
      word: '';
      /**
       * The path ends at an object, an array or a string holding JSON nested deeper than `MAX_SENSITIVE_FIELD_DEPTH`.
       * It wasn't searched, so all of it counts as sensitive.
       */
      tooDeep: true;
    }
);

/**
 * How many objects and arrays deep `findSensitiveFields` searches. Anything that holds keys below that counts as one
 * match, so a deep value can't stall a caller or overflow the stack, and is treated as sensitive.
 */
export const MAX_SENSITIVE_FIELD_DEPTH = 32;

export type SensitiveFieldMatcher = {
  /**
   * The first entry whose words appear next to each other, in order, in the field name, written apart or together:
   * `apiKey` matches `userApiKey` and `apikey`, not `apiSecretKey`.
   */
  match(fieldName: string): string | undefined;
};

const JSON_SEGMENT: SensitiveFieldJsonSegment = { json: true };

/**
 * The words in a field name, lower-cased: split at anything other than a letter or a digit, at a lower-case letter
 * followed by a capital, before the last capital of an acronym (`APIKey` is api, key) and between letters and digits.
 */
export function splitFieldName(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])(?=[A-Z][a-z])/g, '$1 ')
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

/** Matches field names against the organization's sensitive fields. Values are never checked. */
export function createSensitiveFieldMatcher(words: readonly string[]): SensitiveFieldMatcher {
  const entries = words
    .map((word) => {
      const joined = splitFieldName(word).join('');

      return { word, joined, fallbacks: getFallbacks(joined) };
    })
    .filter((entry) => entry.joined !== '');

  return {
    match(fieldName) {
      if (entries.length === 0) {
        return undefined;
      }

      const parts = splitFieldName(fieldName);
      const joined = parts.join('');
      const boundaries = new Set([0]);
      let offset = 0;
      for (const part of parts) {
        offset += part.length;
        boundaries.add(offset);
      }

      return entries.find((entry) => isRunOfWords(joined, entry, boundaries))?.word;
    },
  };
}

/**
 * Every key in the value that matches a sensitive field, down to `MAX_SENSITIVE_FIELD_DEPTH` objects and arrays deep:
 * inside objects, arrays and strings that hold a JSON object or array. A matching key's value isn't searched further,
 * since all of it is sensitive. Below the cap, each value that holds keys is one `tooDeep` match.
 */
export function findSensitiveFields(value: unknown, matcher: SensitiveFieldMatcher): SensitiveFieldMatch[] {
  const matches: SensitiveFieldMatch[] = [];
  replaceSensitiveFields(value, matcher, (match, matched) => {
    matches.push(match);

    return matched;
  });

  return matches;
}

/**
 * The value with each match `findSensitiveFields` reports replaced by what `replace` returns for it. `replace` sees
 * the matches in the same order, each with the value it covers; returning that value keeps it. Only the objects,
 * arrays and JSON strings on the way to a changed value are new, so the value itself comes back when nothing changed,
 * and the input is never changed. A JSON string is parsed once, and serialized back with `JSON.stringify` only when
 * something in it changed.
 */
export function replaceSensitiveFields<T>(
  value: T,
  matcher: SensitiveFieldMatcher,
  replace: (match: SensitiveFieldMatch, matched: unknown) => unknown
): T {
  return walk(value, [], 0, matcher, replace);
}

/**
 * The first key along a value's path that matches a sensitive field: the key itself or a parent, whose whole value is
 * sensitive. The same match `findSensitiveFields` reports for the value, or undefined when it reports none. Past
 * `MAX_SENSITIVE_FIELD_DEPTH`, `findSensitiveFields` reports the value at the cap as `tooDeep`; this function doesn't.
 */
export function findSensitiveFieldInPath(
  path: readonly SensitiveFieldPathSegment[],
  matcher: SensitiveFieldMatcher
): SensitiveFieldMatch | undefined {
  for (const [index, segment] of path.entries()) {
    const word = typeof segment === 'string' ? matcher.match(segment) : undefined;
    if (word) {
      return { path: path.slice(0, index + 1), word };
    }
  }

  return undefined;
}

type SensitiveFieldReplacer = (match: SensitiveFieldMatch, matched: unknown) => unknown;

/**
 * `replaceSensitiveFields` from `path` down. `depth` counts the objects and arrays around the value, the parsed JSON
 * ones included. A match can change a value's type, so `V` holds only for the caller's view.
 */
function walk<V>(
  value: V,
  path: SensitiveFieldPathSegment[],
  depth: number,
  matcher: SensitiveFieldMatcher,
  replace: SensitiveFieldReplacer
): V {
  if (typeof value === 'string') {
    const parsed = parseJsonContainer(value);
    if (parsed === undefined) {
      return value;
    }

    if (depth >= MAX_SENSITIVE_FIELD_DEPTH) {
      return replaceTooDeep(value, parsed, path, replace);
    }

    const walked = walk(parsed, [...path, JSON_SEGMENT], depth, matcher, replace);

    return walked === parsed ? value : (JSON.stringify(walked) as V);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (depth >= MAX_SENSITIVE_FIELD_DEPTH) {
    return replaceTooDeep(value, value, path, replace);
  }

  let changed = false;

  if (Array.isArray(value)) {
    const items = value.map((item, index) => {
      const next = walk(item, [...path, index], depth + 1, matcher, replace);
      changed ||= !Object.is(next, item);

      return next;
    });

    return changed ? (items as V) : value;
  }

  const entries = Object.entries(value).map(([key, child]): [string, unknown] => {
    const childPath = [...path, key];
    const word = matcher.match(key);
    const next = word ? replace({ path: childPath, word }, child) : walk(child, childPath, depth + 1, matcher, replace);
    changed ||= !Object.is(next, child);

    return [key, next];
  });

  // Object.fromEntries defines each key, so a `__proto__` key parsed from JSON stays a plain key.
  return changed ? (Object.fromEntries(entries) as V) : value;
}

/** A value below the cap is replaced whole when it holds anything, since none of it was searched. */
function replaceTooDeep<V>(
  value: V,
  container: object,
  path: SensitiveFieldPathSegment[],
  replace: SensitiveFieldReplacer
): V {
  return Object.keys(container).length > 0 ? (replace({ path, word: '', tooDeep: true }, value) as V) : value;
}

/** The object or array a string holds as JSON, or undefined for any other string. */
function parseJsonContainer(value: string): object | undefined {
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(trimmed);

    return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the entry is a run of adjacent words of the field name, written together: in `userapikey` (user, api, key),
 * `apikey` starts and ends where words do, `pik` doesn't. One pass over the name (Knuth–Morris–Pratt), so neither a
 * long key nor a long entry can stall a caller.
 */
function isRunOfWords(
  joinedName: string,
  entry: { joined: string; fallbacks: number[] },
  boundaries: Set<number>
): boolean {
  const { joined, fallbacks } = entry;
  let matched = 0;

  for (let index = 0; index < joinedName.length; index += 1) {
    while (matched > 0 && joinedName[index] !== joined[matched]) {
      matched = fallbacks[matched - 1] ?? 0;
    }

    if (joinedName[index] === joined[matched]) {
      matched += 1;
    }

    if (matched === joined.length) {
      if (boundaries.has(index + 1 - matched) && boundaries.has(index + 1)) {
        return true;
      }

      matched = fallbacks[matched - 1] ?? 0;
    }
  }

  return false;
}

/** For each prefix of the entry, the length of its longest proper prefix that is also its suffix. */
function getFallbacks(joined: string): number[] {
  const fallbacks = new Array<number>(joined.length).fill(0);
  let length = 0;

  for (let index = 1; index < joined.length; index += 1) {
    while (length > 0 && joined[index] !== joined[length]) {
      length = fallbacks[length - 1] ?? 0;
    }

    if (joined[index] === joined[length]) {
      length += 1;
    }

    fallbacks[index] = length;
  }

  return fallbacks;
}
