import { HIDDEN_VALUE, type ISubscriberResponseDto, type RedactionNote } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import type { WithRedaction } from '@/components/data-privacy/redaction-note';
import { createSubscriberData, withoutHiddenValues } from './preview-context.utils';

const subscriber = (fields: Partial<WithRedaction<ISubscriberResponseDto>>): WithRedaction<ISubscriberResponseDto> => ({
  _id: '6767',
  subscriberId: 'sub_8f21',
  _organizationId: 'org',
  _environmentId: 'env',
  deleted: false,
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
  ...fields,
});

const hiddenProfile: RedactionNote = {
  hidden: ['firstName', 'lastName', 'email', 'phone', 'avatar'],
  wholeBlocks: ['data'],
  filtered: [],
};

describe('createSubscriberData', () => {
  it('copies the profile the picker shows into the preview context', () => {
    expect(
      createSubscriberData(
        subscriber({
          firstName: 'Jane',
          lastName: 'Alvarez',
          email: 'jane@acme.com',
          phone: '+15550100',
          avatar: 'https://cdn.acme.com/jane.png',
          locale: 'en_US',
          timezone: 'Europe/Berlin',
          data: { plan: 'pro' },
        })
      )
    ).toEqual({
      subscriberId: 'sub_8f21',
      firstName: 'Jane',
      lastName: 'Alvarez',
      email: 'jane@acme.com',
      phone: '+15550100',
      avatar: 'https://cdn.acme.com/jane.png',
      locale: 'en_US',
      timezone: 'Europe/Berlin',
      data: { plan: 'pro' },
    });
  });

  it('keeps a subscriber Hide masked as "••••••", with custom data as one "••••••" and no note', () => {
    expect(
      createSubscriberData(
        subscriber({
          firstName: HIDDEN_VALUE,
          lastName: HIDDEN_VALUE,
          email: HIDDEN_VALUE,
          phone: HIDDEN_VALUE,
          avatar: HIDDEN_VALUE,
          locale: 'en_US',
          timezone: 'Europe/Berlin',
          data: { plan: HIDDEN_VALUE },
          redaction: hiddenProfile,
        })
      )
    ).toEqual({
      subscriberId: 'sub_8f21',
      firstName: HIDDEN_VALUE,
      lastName: HIDDEN_VALUE,
      email: HIDDEN_VALUE,
      phone: HIDDEN_VALUE,
      avatar: HIDDEN_VALUE,
      locale: 'en_US',
      timezone: 'Europe/Berlin',
      data: HIDDEN_VALUE,
    });
  });
});

describe('withoutHiddenValues', () => {
  it('leaves out every value Hide masked, so a trigger never saves "••••••" over the stored one', () => {
    expect(
      withoutHiddenValues({
        subscriberId: 'sub_8f21',
        firstName: HIDDEN_VALUE,
        email: HIDDEN_VALUE,
        locale: 'en_US',
        timezone: '',
        data: HIDDEN_VALUE,
      })
    ).toEqual({ subscriberId: 'sub_8f21', locale: 'en_US', timezone: '' });
  });

  it('keeps a subscriber without hidden values as it is', () => {
    const recipient = { subscriberId: 'sub_8f21', firstName: 'Jane', data: { plan: 'pro' } };

    expect(withoutHiddenValues(recipient)).toEqual(recipient);
  });
});
