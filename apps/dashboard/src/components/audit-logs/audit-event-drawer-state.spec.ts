import { describe, expect, it, vi } from 'vitest';
import { drawerStateOf, drawerStepOf, openStepPage } from './audit-event-drawer-state';

function answered(status: number): Error {
  return Object.assign(new Error(`Request failed with ${status}`), { status });
}

describe('audit event drawer state', () => {
  it('shows the event, or a skeleton while it loads', () => {
    expect(drawerStateOf({ hasEvent: true, isLoading: false, error: null })).toBe('event');
    expect(drawerStateOf({ hasEvent: false, isLoading: true, error: null })).toBe('loading');
  });

  it('says the event is gone only when the log no longer has it', () => {
    expect(drawerStateOf({ hasEvent: false, isLoading: false, error: answered(404) })).toBe('missing');
    expect(drawerStateOf({ hasEvent: false, isLoading: false, error: null })).toBe('missing');
  });

  it('offers Try again for any other failure, such as a server or network error', () => {
    expect(drawerStateOf({ hasEvent: false, isLoading: false, error: answered(500) })).toBe('error');
    expect(drawerStateOf({ hasEvent: false, isLoading: false, error: new Error('Failed to fetch') })).toBe('error');
  });
});

describe('audit event drawer steps', () => {
  const events = [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }];
  const both = { previous: 'newer-page', next: 'older-page' };
  const none = { previous: null, next: null };

  it('goes to the next row on the page', () => {
    expect(drawerStepOf({ events, selectedIndex: 1, cursors: none, direction: 'older' })).toEqual({
      kind: 'row',
      eventId: 'e3',
    });
    expect(drawerStepOf({ events, selectedIndex: 1, cursors: none, direction: 'newer' })).toEqual({
      kind: 'row',
      eventId: 'e1',
    });
  });

  it("turns the page at the page's end: older opens the next page's first row, newer the previous page's last", () => {
    expect(drawerStepOf({ events, selectedIndex: 2, cursors: both, direction: 'older' })).toEqual({
      kind: 'page',
      cursor: 'older-page',
      edge: 'first',
    });
    expect(drawerStepOf({ events, selectedIndex: 0, cursors: both, direction: 'newer' })).toEqual({
      kind: 'page',
      cursor: 'newer-page',
      edge: 'last',
    });
  });

  it('stops only at the true start or end of the filtered log', () => {
    expect(drawerStepOf({ events, selectedIndex: 2, cursors: none, direction: 'older' })).toBeUndefined();
    expect(drawerStepOf({ events, selectedIndex: 0, cursors: none, direction: 'newer' })).toBeUndefined();
  });

  it('goes nowhere from an event that is not on the page, such as one opened by a link', () => {
    expect(drawerStepOf({ events, selectedIndex: -1, cursors: both, direction: 'older' })).toBeUndefined();
  });
});

describe('audit event drawer page steps', () => {
  const page = { data: [{ id: 'e21' }, { id: 'e22' }, { id: 'e23' }] };

  it("opens the read page's edge row: its first going older, its last going newer", async () => {
    const open = vi.fn();
    const read = async () => page;

    await openStepPage({
      step: { kind: 'page', cursor: 'older-page', edge: 'first' },
      read,
      stillCurrent: () => true,
      open,
    });
    await openStepPage({
      step: { kind: 'page', cursor: 'newer-page', edge: 'last' },
      read,
      stillCurrent: () => true,
      open,
    });

    expect(open.mock.calls).toEqual([
      ['older-page', 'e21'],
      ['newer-page', 'e23'],
    ]);
  });

  it('opens nothing when a filter or the page changed while the page was read, though the open event stayed', async () => {
    const open = vi.fn();
    let shown = 'filters A · page 1 · event e20';
    const startedFrom = shown;
    // "Filter by actor" while the page is read: the filters change and the open event stays.
    const read = async () => {
      shown = 'filters B · page 1 · event e20';

      return page;
    };

    await openStepPage({
      step: { kind: 'page', cursor: 'older-page', edge: 'first' },
      read,
      stillCurrent: () => shown === startedFrom,
      open,
    });

    expect(open).not.toHaveBeenCalled();
  });
});
