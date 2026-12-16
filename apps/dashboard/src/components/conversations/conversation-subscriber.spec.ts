import { HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import type { ConversationParticipantDto } from '@/api/conversations';
import { getSubscriberChip, isHiddenSubscriber } from './conversation-subscriber';

const agent: ConversationParticipantDto = {
  type: 'agent',
  id: 'agent-1',
  agent: { name: 'Wine expert', identifier: 'wine-expert' },
};

function subscriber(subscriberId: string, details: Partial<ConversationParticipantDto['subscriber']> = {}) {
  return {
    type: 'subscriber',
    id: `participant-${subscriberId}`,
    subscriber: {
      subscriberId,
      firstName: 'Ada',
      lastName: 'Lovelace',
      avatar: 'https://cdn.test/ada.png',
      ...details,
    },
  } satisfies ConversationParticipantDto;
}

const hidden = { firstName: HIDDEN_VALUE, lastName: HIDDEN_VALUE, avatar: HIDDEN_VALUE };

describe('getSubscriberChip', () => {
  it('is undefined without a subscriber participant', () => {
    expect(getSubscriberChip([agent])).toBeUndefined();
    expect(getSubscriberChip(undefined)).toBeUndefined();
  });

  it('names the subscriber, with their details for the avatar', () => {
    const participant = subscriber('sub-1');

    expect(getSubscriberChip([agent, participant])).toEqual({
      type: 'subscriber',
      label: 'Ada Lovelace',
      subscriber: participant.subscriber,
    });
  });

  it('falls back to the subscriber ID, then the participant ID, without a name', () => {
    expect(getSubscriberChip([subscriber('sub-1', { firstName: undefined, lastName: undefined })])).toMatchObject({
      type: 'subscriber',
      label: 'sub-1',
    });
    expect(getSubscriberChip([{ type: 'subscriber', id: 'participant-1', subscriber: null }])).toEqual({
      type: 'subscriber',
      label: 'participant-1',
      subscriber: null,
    });
  });

  it('names the first of several subscribers Hide leaves', () => {
    expect(getSubscriberChip([subscriber('sub-1'), subscriber('sub-2', { firstName: 'Grace' })])).toMatchObject({
      label: 'Ada Lovelace',
    });
  });

  it('labels a subscriber Hide hid by their subscriber ID', () => {
    expect(getSubscriberChip([agent, subscriber('sub-1', hidden)])).toMatchObject({
      type: 'subscriber',
      label: 'sub-1',
    });
  });

  it('groups several subscribers Hide hid, without text', () => {
    expect(getSubscriberChip([subscriber('sub-1', hidden), subscriber('sub-2', hidden)])).toEqual({
      type: 'hiddenGroup',
    });
  });
});

describe('isHiddenSubscriber', () => {
  it('is false without subscriber details or with the ones Hide leaves', () => {
    expect(isHiddenSubscriber(undefined)).toBe(false);
    expect(isHiddenSubscriber(null)).toBe(false);
    expect(isHiddenSubscriber(subscriber('sub-1').subscriber)).toBe(false);
  });

  it('is true when Hide hid the names or the avatar', () => {
    expect(isHiddenSubscriber(subscriber('sub-1', { firstName: HIDDEN_VALUE }).subscriber)).toBe(true);
    expect(isHiddenSubscriber(subscriber('sub-1', { lastName: HIDDEN_VALUE }).subscriber)).toBe(true);
    expect(
      isHiddenSubscriber(
        subscriber('sub-1', { firstName: undefined, lastName: undefined, avatar: HIDDEN_VALUE }).subscriber
      )
    ).toBe(true);
  });
});
