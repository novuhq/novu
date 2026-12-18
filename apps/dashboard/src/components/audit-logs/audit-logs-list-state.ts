import type { IAuditEventsPage } from '@novu/shared';
import { responseStatusOf } from './audit-logs-errors';

export type ListState =
  | 'error'
  | 'upgrade'
  | 'no-access'
  | 'invalid-filter'
  | 'invalid-ip'
  | 'empty'
  | 'no-match'
  | 'list';

/** What the API answers for a filter it doesn't take, such as a mistyped value in a link (422) or a bad cursor (400). */
const REFUSED_FILTER_STATUSES = [400, 422];

/**
 * What the list shows. A failed read says why when its answer does, since trying again can't help: a plan without audit
 * logs (402) shows the upgrade card, a role without access, or audit logs turned off (403), the no-access screen, and a
 * filter the API doesn't take (400, 422), such as one from an old link, offers to clear the filters. Any other failure
 * offers Try again. An IP filter that can't be an address is said to be one before anything is asked. An empty page
 * with only a time range set is "no events in this range", since older events may exist; with any other filter, or
 * past the first page, it is "no match".
 */
export function listStateOf({
  error,
  isEmpty,
  isNarrowed,
  isIpInvalid = false,
}: {
  error: Error | null;
  isEmpty: boolean;
  isNarrowed: boolean;
  /** The IP filter holds something that can't be an IP address, or part of one, so nothing was asked. */
  isIpInvalid?: boolean;
}): ListState {
  if (isIpInvalid) {
    return 'invalid-ip';
  }

  if (error) {
    const status = responseStatusOf(error);

    if (status === 402) {
      return 'upgrade';
    }

    if (status !== undefined && REFUSED_FILTER_STATUSES.includes(status)) {
      return 'invalid-filter';
    }

    return status === 403 ? 'no-access' : 'error';
  }

  if (!isEmpty) {
    return 'list';
  }

  return isNarrowed ? 'no-match' : 'empty';
}

/**
 * Where Previous and Next go. While the list still shows an earlier query's page, before a changed filter or page size
 * loads or while a typed filter settles, they go nowhere: that page's cursors would skip rows of the new query.
 */
export function pageCursorsOf(
  page: IAuditEventsPage | undefined,
  isStale: boolean
): Pick<IAuditEventsPage, 'previous' | 'next'> {
  if (!page || isStale) {
    return { previous: null, next: null };
  }

  return { previous: page.previous, next: page.next };
}

/**
 * What the end of the list says when there are no older events. It is the start of the audit history only when all
 * of it is shown, over the longest range with no other filter; otherwise older events may exist beyond them.
 */
export function listEndLabelOf({
  rangePhrase,
  isLongestRange,
  isNarrowed,
}: {
  /** The range in a sentence, such as "in the last 30 days". */
  rangePhrase: string;
  isLongestRange: boolean;
  isNarrowed: boolean;
}): string {
  if (isNarrowed) {
    return 'No older events match these filters';
  }

  if (!isLongestRange) {
    return `No older events ${rangePhrase}`;
  }

  return 'Start of your audit history · kept for 12 months';
}

/** The note shown when a link's event names the log doesn't know were dropped, naming them. */
export function removedFromLinkNoteOf(removedEvents: string[]): string {
  const count = removedEvents.length;

  return `${count} ${count === 1 ? 'filter' : 'filters'} from the link ${count === 1 ? 'was' : 'were'} removed: ${removedEvents.join(', ')}`;
}

/** The characters IP addresses are written with: digits and dots, and for IPv6 also hex digits and colons. */
const IP_CHARACTERS = /^[0-9a-f:.]+$/i;
/** The longest way an IP address is written: IPv6 ending in an IPv4 address. */
const MAX_IP_LENGTH = 45;

/**
 * Whether the IP filter can look for this: an address, or part of one such as `74.` or `189`, which finds the addresses
 * that hold it. Anything else matches no address, so it isn't sent.
 */
export function isIpSearch(value: string): boolean {
  return value.length <= MAX_IP_LENGTH && IP_CHARACTERS.test(value);
}
