import { HIDDEN_VALUE, type ISubscriberResponseDto } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  getSubscriberFullName,
  getSubscriberNameOrId,
  getSubscriberTitle,
  toSortableColumn,
  withoutHiddenSearch,
} from './utils';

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

describe('getSubscriberNameOrId', () => {
  const runSubscriber = { subscriberId: 'sub-1', firstName: 'Ada', lastName: 'Lovelace' };

  it('is empty without a subscriber', () => {
    expect(getSubscriberNameOrId(undefined)).toBe('');
  });

  it('names the subscriber by their name', () => {
    expect(getSubscriberNameOrId(runSubscriber)).toBe('Ada Lovelace');
  });

  it('names the subscriber by the part of the name they have', () => {
    expect(getSubscriberNameOrId({ ...runSubscriber, firstName: '' })).toBe('Lovelace');
  });

  it('falls back to the subscriber ID without a name', () => {
    expect(getSubscriberNameOrId({ ...runSubscriber, firstName: '', lastName: '' })).toBe('sub-1');
  });

  it('shows the subscriber ID when Hide hid the name', () => {
    expect(getSubscriberNameOrId({ ...runSubscriber, firstName: HIDDEN_VALUE, lastName: HIDDEN_VALUE })).toBe('sub-1');
  });

  it('shows the subscriber ID when Hide hid the only part of the name they have', () => {
    expect(getSubscriberNameOrId({ ...runSubscriber, firstName: HIDDEN_VALUE, lastName: '' })).toBe('sub-1');
  });

  it('is empty when Hide hid the name and there is no subscriber ID', () => {
    expect(
      getSubscriberNameOrId({ ...runSubscriber, subscriberId: '', firstName: HIDDEN_VALUE, lastName: HIDDEN_VALUE })
    ).toBe('');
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

describe('toSortableColumn', () => {
  it('keeps a column the table sorts by, and falls back to _id for any other', () => {
    expect(toSortableColumn('updatedAt')).toBe('updatedAt');
    expect(toSortableColumn('_id')).toBe('_id');

    for (const value of ['email', 'createdAtx', '', null]) {
      expect(toSortableColumn(value)).toBe('_id');
    }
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
