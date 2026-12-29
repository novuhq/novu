import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { isSubscriberProfileHidden } from './hidden-subscriber';

describe('isSubscriberProfileHidden', () => {
  it('is true when Hide hid any of the name, email, phone or avatar', () => {
    expect(isSubscriberProfileHidden({ firstName: HIDDEN_VALUE })).toBe(true);
    expect(isSubscriberProfileHidden({ lastName: HIDDEN_VALUE })).toBe(true);
    expect(isSubscriberProfileHidden({ email: HIDDEN_VALUE, firstName: null })).toBe(true);
    expect(isSubscriberProfileHidden({ phone: HIDDEN_VALUE })).toBe(true);
    expect(isSubscriberProfileHidden({ firstName: undefined, lastName: undefined, avatar: HIDDEN_VALUE })).toBe(true);
  });

  it('is false for real values and for a subscriber without a profile', () => {
    expect(
      isSubscriberProfileHidden({
        firstName: 'Jane',
        lastName: 'Alvarez',
        email: 'jane@acme.com',
        phone: '+15550100',
        avatar: 'https://cdn.acme.com/jane.png',
      })
    ).toBe(false);
    expect(isSubscriberProfileHidden({ firstName: null, email: undefined })).toBe(false);
  });

  it('is false without a subscriber', () => {
    expect(isSubscriberProfileHidden(undefined)).toBe(false);
    expect(isSubscriberProfileHidden(null)).toBe(false);
  });
});
