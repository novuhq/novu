import {
  FILTERED_VALUE,
  formatRedactionPath,
  getFilteredFields,
  type RedactionFilteredField,
  type RedactionNote,
  type SensitiveFieldMatcher,
} from '@novu/shared';

/**
 * The values Filter replaced under each root, with paths from the response item (`payload.otp`). Each root is
 * searched on its own, so a word matching a root's name, such as `payload`, can't hide what was filtered inside it.
 */
export function listFilteredFields(
  roots: Record<string, unknown>,
  matcher: SensitiveFieldMatcher
): RedactionFilteredField[] {
  return Object.entries(roots).flatMap(([root, value]) =>
    getFilteredFields(value, matcher).map(({ path, word }) => ({ path: formatRedactionPath([root, ...path]), word }))
  );
}

/**
 * The query parameters of a stored URL whose value Filter replaced, as `url.query.<name>` with the decoded name:
 * `?token=[filtered]` is listed when `token` matches.
 */
export function listFilteredQueryParameters(url: string, matcher: SensitiveFieldMatcher): RedactionFilteredField[] {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) {
    return [];
  }

  return [...new URLSearchParams(url.slice(queryStart + 1))].flatMap(([name, value]) => {
    const word = value === FILTERED_VALUE ? matcher.match(name) : undefined;

    return word ? [{ path: formatRedactionPath(['url', 'query', name]), word }] : [];
  });
}

/** The note for a response item Hide didn't touch, or undefined when nothing was filtered either. */
export function toFilteredNote(filtered: RedactionFilteredField[]): RedactionNote | undefined {
  return filtered.length > 0 ? { hidden: [], wholeBlocks: [], filtered } : undefined;
}
