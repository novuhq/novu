import { HIDDEN_VALUE, type ISubscriberResponseDto } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { getSubscriberFullName, getSubscriberTitle, isSubscriberProfileHidden, withoutHiddenSearch } from './utils';

const subscriber = (fields: Partial<ISubscriberResponseDto>): ISubscriberResponseDto => ({
  subscriberId: 'sub_8f21',
  _organizationId: 'org',
  _environmentId: 'env',
  deleted: false,
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
  ...fields,
});

describe('getSubscriberFullName', () => {
  it('joins the first and last name, trimming only the ends', () => {
    expect(getSubscriberFullName({ firstName: 'Jane', lastName: 'Alvarez' })).toBe('Jane Alvarez');
    expect(getSubscriberFullName({ firstName: ' Jane', lastName: 'Alvarez ' })).toBe('Jane Alvarez');
    expect(getSubscriberFullName({ firstName: 'Jane', lastName: null })).toBe('Jane');
    expect(getSubscriberFullName({ lastName: 'Alvarez' })).toBe('Alvarez');
  });

  it('is empty without a name', () => {
    expect(getSubscriberFullName({})).toBe('');
    expect(getSubscriberFullName({ firstName: '', lastName: '  ' })).toBe('');
  });

  it('leaves out a name Hide hid, so a subscriber is never named "••••••"', () => {
    expect(getSubscriberFullName({ firstName: HIDDEN_VALUE, lastName: HIDDEN_VALUE })).toBe('');
    expect(getSubscriberFullName({ firstName: HIDDEN_VALUE, lastName: null })).toBe('');
  });
});

describe('getSubscriberTitle', () => {
  it('is the full name when the subscriber has one', () => {
    expect(getSubscriberTitle(subscriber({ firstName: 'Jane', lastName: 'Alvarez', email: 'jane@acme.com' }))).toBe(
      'Jane Alvarez'
    );
  });

  it('falls back to the email, then the phone, then the subscriberId', () => {
    expect(getSubscriberTitle(subscriber({ firstName: ' ', email: 'jane@acme.com', phone: '+15550100' }))).toBe(
      'jane@acme.com'
    );
    expect(getSubscriberTitle(subscriber({ phone: '+15550100' }))).toBe('+15550100');
    expect(getSubscriberTitle(subscriber({}))).toBe('sub_8f21');
  });

  it('is the subscriberId when Hide hid the name, email and phone', () => {
    expect(
      getSubscriberTitle(
        subscriber({ firstName: HIDDEN_VALUE, lastName: HIDDEN_VALUE, email: HIDDEN_VALUE, phone: HIDDEN_VALUE })
      )
    ).toBe('sub_8f21');
  });
});

describe('isSubscriberProfileHidden', () => {
  it('is true when Hide hid any of the name, email, phone or avatar', () => {
    expect(isSubscriberProfileHidden({ firstName: HIDDEN_VALUE })).toBe(true);
    expect(isSubscriberProfileHidden({ lastName: HIDDEN_VALUE })).toBe(true);
    expect(isSubscriberProfileHidden({ email: HIDDEN_VALUE, firstName: null })).toBe(true);
    expect(isSubscriberProfileHidden({ phone: HIDDEN_VALUE })).toBe(true);
    expect(isSubscriberProfileHidden({ avatar: HIDDEN_VALUE })).toBe(true);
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
});

describe('withoutHiddenSearch', () => {
  it('empties the name, email and phone searches and keeps the rest', () => {
    expect(
      withoutHiddenSearch({
        email: 'jane@acme.com',
        phone: '+15550100',
        name: 'Jane',
        subscriberId: 'sub_8f21',
        limit: 20,
      })
    ).toEqual({ email: '', phone: '', name: '', subscriberId: 'sub_8f21', limit: 20 });
  });
});
