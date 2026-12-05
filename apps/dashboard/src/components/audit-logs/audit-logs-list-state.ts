import { responseStatusOf } from './audit-logs-errors';

export type ListState = 'error' | 'upgrade' | 'no-access' | 'empty' | 'no-match' | 'list';

/**
 * What the list shows. A failed read says why when its answer does, since trying again can't help: a plan without audit
 * logs (402) shows the upgrade card and a role without access, or audit logs turned off (403), the no-access screen.
 * Any other failure offers Try again. An empty page with only a time range set is "no events in this range", since
 * older events may exist; with any other filter, or past the first page, it is "no match".
 */
export function listStateOf({
  error,
  isEmpty,
  isNarrowed,
}: {
  error: Error | null;
  isEmpty: boolean;
  isNarrowed: boolean;
}): ListState {
  if (error) {
    const status = responseStatusOf(error);

    if (status === 402) {
      return 'upgrade';
    }

    return status === 403 ? 'no-access' : 'error';
  }

  if (!isEmpty) {
    return 'list';
  }

  return isNarrowed ? 'no-match' : 'empty';
}
