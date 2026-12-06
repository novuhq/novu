import type { IAuditEventsPage } from '@novu/shared';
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
  rangeLabel,
  isLongestRange,
  isNarrowed,
}: {
  rangeLabel: string;
  isLongestRange: boolean;
  isNarrowed: boolean;
}): string {
  if (isNarrowed) {
    return 'No older events match these filters';
  }

  if (!isLongestRange) {
    return `No older events in the ${rangeLabel.charAt(0).toLowerCase()}${rangeLabel.slice(1)}`;
  }

  return 'Start of your audit history · kept for 12 months';
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6_CHARACTERS = /^[0-9a-f:.]+$/i;

/** An IP filter matches exactly, so a half-typed address matches nothing and isn't sent. */
export function isCompleteIp(value: string): boolean {
  return IPV4.test(value) || isIpv6(value);
}

/** A whole IPv6 address, as a URL's host takes one: `2001:` is still being typed, and `::1::` is no address. */
function isIpv6(value: string): boolean {
  if (!value.includes(':') || !IPV6_CHARACTERS.test(value)) {
    return false;
  }

  try {
    return new URL(`http://[${value}]/`).hostname.length > 0;
  } catch {
    return false;
  }
}
