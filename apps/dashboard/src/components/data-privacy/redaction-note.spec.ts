import { HIDDEN_VALUE, type RedactionNote } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { getFilteredWord, isHiddenPath, isWholeBlock, toPreviewSubscriber } from './redaction-note';

function note(changes: Partial<RedactionNote>): RedactionNote {
  return { hidden: [], wholeBlocks: [], filtered: [], ...changes };
}

describe('isHiddenPath', () => {
  it('is false without a note', () => {
    expect(isHiddenPath(undefined, 'email')).toBe(false);
  });

  it('is true for a value the note lists', () => {
    expect(isHiddenPath(note({ hidden: ['email'] }), 'email')).toBe(true);
  });

  it('is false for a value the note leaves out', () => {
    expect(isHiddenPath(note({ hidden: ['email'] }), 'phone')).toBe(false);
  });

  it('is true for a whole block and everything inside it', () => {
    const blocks = note({ wholeBlocks: ['payload'] });

    expect(isHiddenPath(blocks, 'payload')).toBe(true);
    expect(isHiddenPath(blocks, 'payload.user.email')).toBe(true);
  });

  it('is false for the parent of a hidden value', () => {
    expect(isHiddenPath(note({ hidden: ['payload.otp'] }), 'payload')).toBe(false);
  });

  it('is false for a key that only starts like a hidden block', () => {
    expect(isHiddenPath(note({ wholeBlocks: ['payload'] }), 'payloadVersion')).toBe(false);
  });

  it('reads a path given as keys and array indexes', () => {
    const jobs = note({ hidden: ['jobs.0.payload.otp'] });

    expect(isHiddenPath(jobs, ['jobs', 0, 'payload', 'otp'])).toBe(true);
    expect(isHiddenPath(jobs, ['jobs', '0', 'payload', 'otp'])).toBe(true);
    expect(isHiddenPath(jobs, ['jobs', 1, 'payload', 'otp'])).toBe(false);
  });

  it('keeps a key with a dot apart from a nested path', () => {
    const dotted = note({ hidden: ['user\\.email'] });

    expect(isHiddenPath(dotted, ['user.email'])).toBe(true);
    expect(isHiddenPath(dotted, ['user', 'email'])).toBe(false);
  });

  it('keeps keys of digits as they are written', () => {
    const codes = note({ hidden: ['codes.01', 'ids.1234567890123456789'] });

    expect(isHiddenPath(codes, ['codes', '01'])).toBe(true);
    expect(isHiddenPath(codes, ['codes', '1'])).toBe(false);
    expect(isHiddenPath(codes, ['ids', '1234567890123456789'])).toBe(true);
    expect(isHiddenPath(codes, ['ids', '1234567890123456800'])).toBe(false);
  });

  it('keeps a key ending in a backslash apart from a block', () => {
    const slashed = note({ wholeBlocks: ['a\\\\'] });

    expect(isHiddenPath(slashed, ['a\\', 'b'])).toBe(true);
    expect(isHiddenPath(slashed, ['a\\.b'])).toBe(false);
  });
});

describe('isWholeBlock', () => {
  it('is false without a note', () => {
    expect(isWholeBlock(undefined, 'data')).toBe(false);
  });

  it('is true for a block the note lists and anything inside it', () => {
    const blocks = note({ wholeBlocks: ['data'] });

    expect(isWholeBlock(blocks, 'data')).toBe(true);
    expect(isWholeBlock(blocks, ['data', 'region'])).toBe(true);
  });

  it('is false for a single hidden value', () => {
    expect(isWholeBlock(note({ hidden: ['email'] }), 'email')).toBe(false);
  });

  it('is false for the parent of a whole block', () => {
    expect(isWholeBlock(note({ wholeBlocks: ['channels.0.credentials'] }), 'channels.0')).toBe(false);
  });
});

describe('toPreviewSubscriber', () => {
  const masked = {
    _id: '64f1c0ffee',
    subscriberId: 'subscriber-1',
    firstName: HIDDEN_VALUE,
    lastName: HIDDEN_VALUE,
    email: HIDDEN_VALUE,
    phone: HIDDEN_VALUE,
    avatar: HIDDEN_VALUE,
    locale: 'en_US',
    timezone: 'Europe/Berlin',
    data: { plan: HIDDEN_VALUE, seats: HIDDEN_VALUE },
  };
  const hiddenProfile = note({
    hidden: ['firstName', 'lastName', 'email', 'phone', 'avatar'],
    wholeBlocks: ['data'],
  });

  it('collapses custom data hidden as a block into one value and leaves the rest as the API sent it', () => {
    expect(toPreviewSubscriber(masked, hiddenProfile)).toEqual({
      _id: '64f1c0ffee',
      subscriberId: 'subscriber-1',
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

  it('keeps custom data as an object when the note hides only other fields', () => {
    const subscriber = { subscriberId: 'subscriber-1', firstName: 'Ada', email: HIDDEN_VALUE, data: { plan: 'pro' } };

    expect(toPreviewSubscriber(subscriber, note({ hidden: ['email'] }))).toEqual({
      subscriberId: 'subscriber-1',
      firstName: 'Ada',
      email: HIDDEN_VALUE,
      data: { plan: 'pro' },
    });
  });

  it('leaves a subscriber without a note as it is', () => {
    const subscriber = { subscriberId: 'subscriber-1', firstName: 'Ada', data: { plan: 'pro' } };

    expect(toPreviewSubscriber(subscriber, undefined)).toEqual(subscriber);
  });

  it('reads the note the subscriber carries, and leaves it out of the preview', () => {
    const preview = toPreviewSubscriber({ ...masked, redaction: hiddenProfile });

    expect(preview.data).toBe(HIDDEN_VALUE);
    expect(preview).not.toHaveProperty('redaction');
  });

  it('leaves the subscriber it was given unchanged', () => {
    const subscriber = structuredClone(masked);

    toPreviewSubscriber(subscriber, hiddenProfile);

    expect(subscriber).toEqual(masked);
  });
});

describe('getFilteredWord', () => {
  const filtered = note({
    filtered: [
      { path: 'payload.otp', word: 'otp' },
      { path: 'payload.user.resetToken', word: 'token' },
      { path: 'jobs.0.digest.events.1.otp', word: 'otp' },
    ],
  });

  it('is undefined without a note', () => {
    expect(getFilteredWord(undefined, 'payload.otp')).toBeUndefined();
  });

  it('is the word the key of a filtered value matched', () => {
    expect(getFilteredWord(filtered, 'payload.otp')).toBe('otp');
    expect(getFilteredWord(filtered, 'payload.user.resetToken')).toBe('token');
  });

  it('is undefined for a value the note leaves out, even one that reads [filtered]', () => {
    expect(getFilteredWord(filtered, 'payload.name')).toBeUndefined();
    expect(getFilteredWord(filtered, 'overrides.otp')).toBeUndefined();
  });

  it('is undefined for the parent of a filtered value', () => {
    expect(getFilteredWord(filtered, 'payload.user')).toBeUndefined();
    expect(getFilteredWord(filtered, 'payload')).toBeUndefined();
  });

  it('is undefined for a value the note lists as hidden only', () => {
    expect(getFilteredWord(note({ hidden: ['payload.otp'] }), 'payload.otp')).toBeUndefined();
  });

  it('reads a path given as keys and array indexes', () => {
    expect(getFilteredWord(filtered, ['jobs', 0, 'digest', 'events', 1, 'otp'])).toBe('otp');
    expect(getFilteredWord(filtered, ['jobs', 0, 'digest', 'events', 0, 'otp'])).toBeUndefined();
  });

  it('keeps a key with a dot apart from a nested path', () => {
    const dotted = note({ filtered: [{ path: 'requestBody.user\\.token', word: 'token' }] });

    expect(getFilteredWord(dotted, ['requestBody', 'user.token'])).toBe('token');
    expect(getFilteredWord(dotted, ['requestBody', 'user', 'token'])).toBeUndefined();
  });
});
