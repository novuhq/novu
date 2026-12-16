import { findSensitiveFields, type SensitiveFieldMatch, type SensitiveFieldMatcher } from './sensitive-field-matcher';

/** What a sensitive field's value is replaced with in the copies Novu keeps of a run or a request. */
export const FILTERED_VALUE = '[filtered]';

/** The matches of one value as a tree of their paths, so each container on the way is copied or read once. */
type MatchNode = {
  match?: SensitiveFieldMatch;
  children: Map<string | number, MatchNode>;
  /** Where the value is a string that holds JSON, parsed to reach the matches inside it. */
  json?: MatchNode;
};

/**
 * The value with every key that `findSensitiveFields` reports set to `FILTERED_VALUE`, inside objects, arrays and
 * strings that hold JSON; a value nested below `MAX_SENSITIVE_FIELD_DEPTH` is replaced whole. Only the objects, arrays
 * and JSON strings on the way to a match are new (a JSON string is serialized back with `JSON.stringify`, so its
 * formatting isn't kept); everything else is shared with the input, which is never changed. When nothing matches, the
 * value itself comes back. Filtering a filtered value changes nothing.
 */
export function filterSensitiveFields<T>(value: T, matcher: SensitiveFieldMatcher): T {
  return filterNode(value, buildMatchTree(findSensitiveFields(value, matcher)));
}

/**
 * `filterSensitiveFields` for a serialized column such as `payload`, `raw_data` or `request_body`. Text that isn't a
 * JSON object or array, or holds no match, comes back unchanged.
 */
export function filterSensitiveJson(json: string, matcher: SensitiveFieldMatcher): string {
  return filterSensitiveFields(json, matcher);
}

/**
 * The matches whose value is exactly `FILTERED_VALUE`, inside strings that hold JSON too: the fields a filtered copy
 * no longer holds. A value replaced for being too deep isn't listed, since no key of it matched.
 */
export function getFilteredFields(value: unknown, matcher: SensitiveFieldMatcher): SensitiveFieldMatch[] {
  const filtered: SensitiveFieldMatch[] = [];
  collectFiltered(value, buildMatchTree(findSensitiveFields(value, matcher)), filtered);

  return filtered;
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

/** The positions of the pattern's segments that hold a parameter whose name matches. */
function findSensitiveRouteSegments(routePattern: string | undefined, matcher: SensitiveFieldMatcher): Set<number> {
  const sensitive = new Set<number>();
  for (const [index, segment] of (routePattern ?? '').split('/').entries()) {
    for (const [, name] of segment.matchAll(/:([A-Za-z_$][\w$]*)/g)) {
      if (name && matcher.match(name)) {
        sensitive.add(index);
      }
    }
  }

  return sensitive;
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

function buildMatchTree(matches: SensitiveFieldMatch[]): MatchNode {
  const root = createNode();
  for (const match of matches) {
    let node = root;
    for (const segment of match.path) {
      if (typeof segment === 'object') {
        node.json ??= createNode();
        node = node.json;
        continue;
      }

      let child = node.children.get(segment);
      if (!child) {
        child = createNode();
        node.children.set(segment, child);
      }
      node = child;
    }
    node.match = match;
  }

  return root;
}

function createNode(): MatchNode {
  return { children: new Map() };
}

/** The value with its matches replaced. A match can change a value's type, so `T` holds only for the caller's view. */
function filterNode<T>(value: T, node: MatchNode): T {
  if (node.match) {
    return FILTERED_VALUE as T;
  }

  if (node.json && typeof value === 'string') {
    return JSON.stringify(filterNode(JSON.parse(value), node.json)) as T;
  }

  if (node.children.size === 0) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item, index) => {
      const child = node.children.get(index);

      return child ? filterNode(item, child) : item;
    }) as T;
  }

  // Object.fromEntries defines each key, so a `__proto__` key parsed from JSON stays a plain key.
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, child]) => {
      const childNode = node.children.get(key);

      return [key, childNode ? filterNode(child, childNode) : child];
    })
  ) as T;
}

function collectFiltered(value: unknown, node: MatchNode, filtered: SensitiveFieldMatch[]): void {
  if (node.match) {
    if (value === FILTERED_VALUE && !node.match.tooDeep) {
      filtered.push(node.match);
    }

    return;
  }

  if (node.json && typeof value === 'string') {
    collectFiltered(JSON.parse(value), node.json, filtered);

    return;
  }

  for (const [segment, child] of node.children) {
    collectFiltered((value as Record<string | number, unknown>)[segment], child, filtered);
  }
}
