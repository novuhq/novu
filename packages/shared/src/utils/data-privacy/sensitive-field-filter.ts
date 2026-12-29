import {
  createSensitiveFieldMatcher,
  replaceSensitiveFields,
  type SensitiveFieldMatch,
  type SensitiveFieldMatcher,
} from './sensitive-field-matcher';

/** What a sensitive field's value is replaced with in the copies Novu keeps of a run or a request. */
export const FILTERED_VALUE = '[filtered]';

/**
 * The value with every key that `findSensitiveFields` reports set to `FILTERED_VALUE`, inside objects, arrays and
 * strings that hold JSON; a value nested below `MAX_SENSITIVE_FIELD_DEPTH` is replaced whole. Copies only what leads
 * to a change (see `replaceSensitiveFields`), so the value itself comes back when nothing matches or it was filtered
 * already, and the input is never changed. A JSON string with a match is serialized back with `JSON.stringify`: its
 * formatting isn't kept, numbers beyond `Number.MAX_SAFE_INTEGER` lose precision and a repeated key keeps its last
 * value.
 */
export function filterSensitiveFields<T>(value: T, matcher: SensitiveFieldMatcher): T {
  return replaceSensitiveFields(value, matcher, () => FILTERED_VALUE);
}

// The matcher of each list in use, so the list a job or a run carries builds it once for all of its writes.
const matchersByWords = new WeakMap<readonly string[], SensitiveFieldMatcher>();

/**
 * `filterSensitiveFields` with the words a run or a conversation saved, or the value itself without a list or with an
 * empty one. The matcher is built once per array and reused while the array lives, so the array mustn't change after
 * its first use; a list read from the database never does.
 */
export function filterWithSensitiveFields<T>(value: T, words: readonly string[] | undefined): T {
  if (!words?.length) {
    return value;
  }

  let matcher = matchersByWords.get(words);
  if (!matcher) {
    matcher = createSensitiveFieldMatcher(words);
    matchersByWords.set(words, matcher);
  }

  return filterSensitiveFields(value, matcher);
}

/**
 * The matches whose value is exactly `FILTERED_VALUE`, inside strings that hold JSON too: the fields a filtered copy
 * no longer holds. A value replaced for being too deep is never listed, since no key of it matched: its match covers
 * an object, an array or a JSON string, never `FILTERED_VALUE`.
 */
export function getFilteredFields(value: unknown, matcher: SensitiveFieldMatcher): SensitiveFieldMatch[] {
  const filtered: SensitiveFieldMatch[] = [];
  replaceSensitiveFields(value, matcher, (match, matched) => {
    if (matched === FILTERED_VALUE) {
      filtered.push(match);
    }

    return matched;
  });

  return filtered;
}

// The parts of a run Resend triggers again with, as roots of the paths a run's `RedactionNote` lists.
const RESEND_ROOTS = ['payload', 'overrides'];

/** Why Resend refuses a run `blocksResend` blocks: the API's 409 message and the dashboard's tooltip on Resend. */
export const FILTERED_RESEND_MESSAGE = 'Can’t resend. Sensitive values were filtered.';

/**
 * Whether Resend refuses a run, from the values its `RedactionNote` lists as filtered: Resend triggers the run again
 * with its payload and overrides, so a value Filter replaced in either would be delivered as `FILTERED_VALUE`. Values
 * filtered only in its jobs' copies, such as the events a digest collected from other runs, don't reach the new run.
 * The API's 409 and the dashboard's disabled Resend button both decide with this.
 */
export function blocksResend(filtered: readonly { path: string }[] | undefined): boolean {
  return (filtered ?? []).some(({ path }) => RESEND_ROOTS.some((root) => path.startsWith(`${root}.`)));
}

/**
 * A request's URL and path with the values of matching parameters set to `FILTERED_VALUE`, stored as is rather than
 * percent-encoded. `url` is the URL as requested, with or without its query string (Express's `req.originalUrl`),
 * `path` the path alone (`req.path`) and `routePattern` the route it matched (`req.route?.path`).
 *
 * - Query parameters: a parameter whose decoded name matches keeps its name as sent: `?token=abc123` becomes
 *   `?token=[filtered]`, and so does `?user[token]=abc123`. A parameter without `=` has no value and stays.
 * - Route parameters: path segments are paired with the pattern's segments by position, so with the pattern
 *   `/v1/x/:token` the path `/v1/x/abc` becomes `/v1/x/[filtered]`, in both `path` and `url`.
 *
 * Both come back unchanged when nothing matches.
 */
export function filterQueryAndRouteParams(
  url: string,
  path: string,
  routePattern: string | undefined,
  matcher: SensitiveFieldMatcher
): { url: string; path: string } {
  const sensitiveSegments = findSensitiveRouteSegments(routePattern, matcher);
  const queryStart = url.indexOf('?');
  const urlPath = queryStart === -1 ? url : url.slice(0, queryStart);
  const query = queryStart === -1 ? '' : `?${filterQuery(url.slice(queryStart + 1), matcher)}`;

  return {
    url: `${filterRoute(urlPath, sensitiveSegments)}${query}`,
    path: filterRoute(path, sensitiveSegments),
  };
}

/**
 * The parameters a route pattern names, as Express reads them, with the position of the `/` segment each is in:
 * `/v1/x/:token` names `token` in segment 3.
 */
export function listRouteParameters(routePattern: string | undefined): Array<{ segment: number; name: string }> {
  return (routePattern ?? '')
    .split('/')
    .flatMap((text, segment) =>
      [...text.matchAll(/:([A-Za-z_$][\w$]*)/g)].flatMap(([, name]) => (name ? [{ segment, name }] : []))
    );
}

/** The positions of the pattern's segments that hold a parameter whose name matches. */
function findSensitiveRouteSegments(routePattern: string | undefined, matcher: SensitiveFieldMatcher): Set<number> {
  return new Set(
    listRouteParameters(routePattern)
      .filter(({ name }) => matcher.match(name))
      .map(({ segment }) => segment)
  );
}

function filterRoute(path: string, sensitiveSegments: Set<number>): string {
  if (sensitiveSegments.size === 0) {
    return path;
  }

  return path
    .split('/')
    .map((segment, index) => (sensitiveSegments.has(index) ? FILTERED_VALUE : segment))
    .join('/');
}

function filterQuery(query: string, matcher: SensitiveFieldMatcher): string {
  return query
    .split('&')
    .map((parameter) => {
      const equals = parameter.indexOf('=');
      if (equals === -1) {
        return parameter;
      }

      const name = parameter.slice(0, equals);

      return matcher.match(decodeQueryName(name)) ? `${name}=${FILTERED_VALUE}` : parameter;
    })
    .join('&');
}

/** The name as a query parser reads it: `+` is a space. A name that isn't valid percent-encoding is read as sent. */
function decodeQueryName(name: string): string {
  try {
    return decodeURIComponent(name.replace(/\+/g, ' '));
  } catch {
    return name;
  }
}
