import type { NotificationEntity } from '@novu/dal';
import {
  createSensitiveFieldMatcher,
  FILTERED_VALUE,
  formatRedactionPath,
  getFilteredFields,
  type RedactionFilteredField,
  type RedactionNote,
  type SensitiveFieldMatcher,
} from '@novu/shared';

type RedactionPathSegment = string | number;

/** A run with the copies of its values a response carries: its jobs' payload, overrides and digest events. */
type RunCopies = Pick<NotificationEntity, 'payload' | 'overrides' | 'sensitiveFields'> & {
  jobs?: Array<{ payload?: unknown; overrides?: unknown; digest?: { events?: unknown } }>;
};

// A route parameter in a pattern, as Express names it (the same rule `filterQueryAndRouteParams` filters by).
const ROUTE_PARAMETER = /:([A-Za-z_$][\w$]*)/g;

/**
 * The values Filter replaced under each root, with paths from the response item (`payload.otp`), below `prefix`. Each
 * root is searched on its own, so a word matching a root's name, such as `payload`, can't hide what was filtered
 * inside it.
 */
export function listFilteredFields(
  roots: Record<string, unknown>,
  matcher: SensitiveFieldMatcher,
  prefix: RedactionPathSegment[] = []
): RedactionFilteredField[] {
  return Object.entries(roots).flatMap(([root, value]) =>
    getFilteredFields(value, matcher).map(({ path, word }) => ({
      path: formatRedactionPath([...prefix, root, ...path]),
      word,
    }))
  );
}

/**
 * The note of what Filter replaced in a run when it ended, found with the run's own words: its payload and overrides,
 * and its jobs' copies of them and digest events when given. Undefined for a run without words or nothing filtered.
 * The Activity feed returns it, and Resend reads it with `blocksResend`, as the dashboard does, so they agree.
 */
export function getRunFilteredNote(run: RunCopies): RedactionNote | undefined {
  return toFilteredNote(listRunFilteredFields(run));
}

function listRunFilteredFields({
  payload,
  overrides,
  sensitiveFields,
  jobs = [],
}: RunCopies): RedactionFilteredField[] {
  if (!sensitiveFields?.length) {
    return [];
  }

  const matcher = createSensitiveFieldMatcher(sensitiveFields);

  return [
    ...listFilteredFields({ payload, overrides }, matcher),
    ...jobs.flatMap((job, index) => [
      ...listFilteredFields({ payload: job.payload, overrides: job.overrides }, matcher, ['jobs', index]),
      ...listFilteredFields({ events: job.digest?.events }, matcher, ['jobs', index, 'digest']),
    ]),
  ];
}

/**
 * The parameters Filter replaced in a stored URL: route parameters as `url.params.<name>`, paired with `urlPattern`
 * by segment, and query parameters as `url.query.<name>` by their decoded name.
 */
export function listFilteredUrlParameters(
  url: string,
  urlPattern: string,
  matcher: SensitiveFieldMatcher
): RedactionFilteredField[] {
  const queryStart = url.indexOf('?');
  const pathSegments = (queryStart === -1 ? url : url.slice(0, queryStart)).split('/');
  const routeParameters = urlPattern
    .split('/')
    .flatMap((segment, index) =>
      pathSegments[index] === FILTERED_VALUE ? [...segment.matchAll(ROUTE_PARAMETER)].map(([, name]) => name) : []
    );
  const queryParameters =
    queryStart === -1
      ? []
      : [...new URLSearchParams(url.slice(queryStart + 1))].flatMap(([name, value]) =>
          value === FILTERED_VALUE ? [name] : []
        );

  return [
    ...listMatchingNames(routeParameters, ['url', 'params'], matcher),
    ...listMatchingNames(queryParameters, ['url', 'query'], matcher),
  ];
}

/** The note for a response item Hide didn't touch, or undefined when nothing was filtered either. */
export function toFilteredNote(filtered: RedactionFilteredField[]): RedactionNote | undefined {
  return filtered.length > 0 ? { hidden: [], wholeBlocks: [], filtered } : undefined;
}

function listMatchingNames(
  names: string[],
  prefix: RedactionPathSegment[],
  matcher: SensitiveFieldMatcher
): RedactionFilteredField[] {
  return names.flatMap((name) => {
    const word = matcher.match(name);

    return word ? [{ path: formatRedactionPath([...prefix, name]), word }] : [];
  });
}
