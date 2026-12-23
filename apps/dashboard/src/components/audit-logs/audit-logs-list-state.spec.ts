import { describe, expect, it } from 'vitest';
import { isIpSearch, listEndLabelOf, listStateOf, pageCursorsOf, removedFromLinkNoteOf } from './audit-logs-list-state';

/** An error as the API client throws it, with the status the API answered. */
function answered(status: number): Error {
  return Object.assign(new Error(`Request failed with ${status}`), { status });
}

describe('audit log list state', () => {
  it('shows the list, or the error with Try again', () => {
    expect(listStateOf({ error: null, isEmpty: false, isNarrowed: false })).toBe('list');
    expect(listStateOf({ error: answered(500), isEmpty: true, isNarrowed: false })).toBe('error');
    expect(listStateOf({ error: new Error('Failed to fetch'), isEmpty: true, isNarrowed: false })).toBe('error');
  });

  it('shows the upgrade card or the no-access screen when access ended while the tab was open', () => {
    expect(listStateOf({ error: answered(402), isEmpty: true, isNarrowed: false })).toBe('upgrade');
    expect(listStateOf({ error: answered(403), isEmpty: true, isNarrowed: false })).toBe('no-access');
  });

  it('names the time range when only the range is set, since older events may exist', () => {
    expect(listStateOf({ error: null, isEmpty: true, isNarrowed: false })).toBe('empty');
  });

  it('says no match when another filter is on, or past the first page', () => {
    expect(listStateOf({ error: null, isEmpty: true, isNarrowed: true })).toBe('no-match');
  });

  it("offers to clear the filters when the API refuses one, such as an old link's value or a bad cursor", () => {
    expect(listStateOf({ error: answered(422), isEmpty: true, isNarrowed: true })).toBe('invalid-filter');
    expect(listStateOf({ error: answered(400), isEmpty: true, isNarrowed: true })).toBe('invalid-filter');
  });

  it('says an IP filter that no address can match is not an IP address, rather than no match', () => {
    expect(listStateOf({ error: null, isEmpty: true, isNarrowed: true, isIpInvalid: true })).toBe('invalid-ip');
  });
});

describe('audit log link note', () => {
  it('names the event filters a link lost', () => {
    expect(removedFromLinkNoteOf(['workflow.renamed'])).toBe('1 filter from the link was removed: workflow.renamed');
    expect(removedFromLinkNoteOf(['a.b', 'c.d'])).toBe('2 filters from the link were removed: a.b, c.d');
  });
});

describe('audit log pages', () => {
  const page = { data: [], previous: 'cursor-newer', next: 'cursor-older', totalCount: 60, totalCountCapped: false };

  it("goes to the page's neighbours", () => {
    expect(pageCursorsOf(page, false)).toEqual({ previous: 'cursor-newer', next: 'cursor-older' });
  });

  it("goes nowhere while an earlier query's page is shown, as its cursors would skip rows of the new one", () => {
    expect(pageCursorsOf(page, true)).toEqual({ previous: null, next: null });
    expect(pageCursorsOf(undefined, false)).toEqual({ previous: null, next: null });
  });
});

describe('audit log list end', () => {
  it('says there are no older events when all of the log is shown', () => {
    expect(listEndLabelOf({ rangePhrase: 'in the last 12 months', isLongestRange: true, isNarrowed: false })).toBe(
      'No older events'
    );
  });

  it('names the retention limit when the oldest event shown is close to it, and not otherwise', () => {
    const now = Date.UTC(2026, 11, 15);

    for (const isNarrowed of [false, true]) {
      expect(
        listEndLabelOf({
          rangePhrase: 'in the last 12 months',
          isLongestRange: true,
          isNarrowed,
          oldestShownAt: '2025-12-20T09:00:00.000Z',
          now,
        })
      ).toBe('Older events are deleted after 12 months');
    }

    expect(
      listEndLabelOf({
        rangePhrase: 'in the last 12 months',
        isLongestRange: true,
        isNarrowed: false,
        oldestShownAt: '2026-03-01T09:00:00.000Z',
        now,
      })
    ).toBe('No older events');
  });

  it('says no older events in a shorter range, or matching other filters', () => {
    expect(listEndLabelOf({ rangePhrase: 'in the last 30 days', isLongestRange: false, isNarrowed: false })).toBe(
      'No older events in the last 30 days'
    );
    expect(
      listEndLabelOf({
        rangePhrase: 'between Nov 09, 13:47 and Dec 09, 13:47',
        isLongestRange: false,
        isNarrowed: false,
      })
    ).toBe('No older events between Nov 09, 13:47 and Dec 09, 13:47');
    expect(listEndLabelOf({ rangePhrase: 'in the last 12 months', isLongestRange: true, isNarrowed: true })).toBe(
      'No older events match these filters'
    );
  });
});

describe('audit log IP filter', () => {
  it('sends whole IPv4 and IPv6 addresses, and part of one', () => {
    for (const ip of ['192.0.2.10', '::1', '2001:DB8::1', '::ffff:192.0.2.1', '89', '89.64.', '74.', '.189', 'db8']) {
      expect(isIpSearch(ip), ip).toBe(true);
    }
  });

  it('holds back what no IP address starts with', () => {
    for (const ip of ['::1]:80/[', '192.0.2.0/24', '10.0.0.1 ', 'not-an-ip', '1'.repeat(46)]) {
      expect(isIpSearch(ip), ip).toBe(false);
    }
  });
});
