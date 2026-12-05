import { describe, expect, it } from 'vitest';
import { listStateOf } from './audit-logs-list-state';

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
