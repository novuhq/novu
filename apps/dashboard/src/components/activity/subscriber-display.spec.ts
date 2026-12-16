import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { getSubscriberDisplay, isSubscriberNameHidden } from './subscriber-display';

const subscriber = { _id: 'internal-1', subscriberId: 'sub-1', firstName: 'Ada', lastName: 'Lovelace' };

describe('getSubscriberDisplay', () => {
  it('is empty without a subscriber', () => {
    expect(getSubscriberDisplay(undefined)).toBe('');
  });

  it('names the subscriber by their name', () => {
    expect(getSubscriberDisplay(subscriber)).toBe('Ada Lovelace');
  });

  it('names the subscriber by the part of the name they have', () => {
    expect(getSubscriberDisplay({ ...subscriber, firstName: '' })).toBe('Lovelace');
  });

  it('falls back to the subscriber ID without a name', () => {
    expect(getSubscriberDisplay({ ...subscriber, firstName: '', lastName: '' })).toBe('sub-1');
  });

  it('shows the subscriber ID when Hide hid the name', () => {
    expect(getSubscriberDisplay({ ...subscriber, firstName: HIDDEN_VALUE, lastName: HIDDEN_VALUE })).toBe('sub-1');
  });

  it('shows the subscriber ID when Hide hid the only part of the name they have', () => {
    expect(getSubscriberDisplay({ ...subscriber, firstName: HIDDEN_VALUE, lastName: '' })).toBe('sub-1');
  });

  it('is empty when Hide hid the name and there is no subscriber ID', () => {
    expect(getSubscriberDisplay({ ...subscriber, subscriberId: '', firstName: HIDDEN_VALUE })).toBe('');
  });
});

describe('isSubscriberNameHidden', () => {
  it('is false for a name Hide left', () => {
    expect(isSubscriberNameHidden(subscriber)).toBe(false);
  });

  it('is false without a name', () => {
    expect(isSubscriberNameHidden({ firstName: '', lastName: '' })).toBe(false);
  });

  it('is true when Hide hid either part of the name', () => {
    expect(isSubscriberNameHidden({ firstName: HIDDEN_VALUE, lastName: '' })).toBe(true);
    expect(isSubscriberNameHidden({ firstName: 'Ada', lastName: HIDDEN_VALUE })).toBe(true);
  });
});
