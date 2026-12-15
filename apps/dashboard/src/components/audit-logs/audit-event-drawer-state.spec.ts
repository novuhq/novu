import { describe, expect, it } from 'vitest';
import { drawerStateOf } from './audit-event-drawer-state';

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
