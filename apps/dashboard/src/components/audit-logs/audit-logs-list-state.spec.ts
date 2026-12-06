import { describe, expect, it } from 'vitest';
import { isCompleteIp, listEndLabelOf, listStateOf, pageCursorsOf } from './audit-logs-list-state';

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
});

describe('audit log pages', () => {
  const page = { data: [], previous: 'cursor-newer', next: 'cursor-older' };

  it("goes to the page's neighbours", () => {
    expect(pageCursorsOf(page, false)).toEqual({ previous: 'cursor-newer', next: 'cursor-older' });
  });

  it("goes nowhere while an earlier query's page is shown, as its cursors would skip rows of the new one", () => {
    expect(pageCursorsOf(page, true)).toEqual({ previous: null, next: null });
    expect(pageCursorsOf(undefined, false)).toEqual({ previous: null, next: null });
  });
});

describe('audit log list end', () => {
  it('is the start of the audit history only when all of it is shown', () => {
    expect(listEndLabelOf({ rangeLabel: 'Last 12 months', isLongestRange: true, isNarrowed: false })).toBe(
      'Start of your audit history · kept for 12 months'
    );
  });

  it('says no older events in a shorter range, or matching other filters', () => {
    expect(listEndLabelOf({ rangeLabel: 'Last 30 days', isLongestRange: false, isNarrowed: false })).toBe(
      'No older events in the last 30 days'
    );
    expect(listEndLabelOf({ rangeLabel: 'Last 12 months', isLongestRange: true, isNarrowed: true })).toBe(
      'No older events match these filters'
    );
  });
});

describe('audit log IP filter', () => {
  it('sends whole IPv4 and IPv6 addresses', () => {
    for (const ip of ['192.0.2.10', '::1', '2001:db8::1', '2001:db8:0:0:0:0:2:1', '::ffff:192.0.2.1']) {
      expect(isCompleteIp(ip), ip).toBe(true);
    }
  });

  it('holds back an address still being typed, or no address at all', () => {
    for (const ip of ['192.0.2', '2001:', '2001:db8:', '::1::', '1:2:3:4:5:6:7:8:9', '::1]:80/[', 'db8']) {
      expect(isCompleteIp(ip), ip).toBe(false);
    }
  });
});
