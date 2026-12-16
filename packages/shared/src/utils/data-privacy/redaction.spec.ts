import { describe, expect, it } from 'vitest';
import { DataClassEnum } from './data-class';
import { resolveDataPrivacySettings } from './data-privacy-settings';
import {
  formatRedactionPath,
  HIDDEN_VALUE,
  hidesAnything,
  isHiddenValue,
  parseRedactionPath,
  resolveHideModes,
} from './redaction';

describe('formatRedactionPath', () => {
  it('joins keys and array indexes with dots', () => {
    expect(formatRedactionPath(['payload', 'items', 0, 'otp'])).toBe('payload.items.0.otp');
  });

  it('escapes dots and backslashes inside a key', () => {
    expect(formatRedactionPath(['data', 'user.email', 'a\\b'])).toBe('data.user\\.email.a\\\\b');
  });

  it('skips the marks where a string holding JSON was parsed', () => {
    expect(formatRedactionPath(['requestBody', { json: true }, 'payload', 'otp'])).toBe('requestBody.payload.otp');
  });

  it('is empty for the root', () => {
    expect(formatRedactionPath([])).toBe('');
  });
});

describe('parseRedactionPath', () => {
  it('splits keys and turns indexes into numbers', () => {
    expect(parseRedactionPath('payload.items.0.otp')).toEqual(['payload', 'items', 0, 'otp']);
  });

  it('reads escaped dots and backslashes as part of the key', () => {
    expect(parseRedactionPath('data.user\\.email.a\\\\b')).toEqual(['data', 'user.email', 'a\\b']);
  });

  it('reverses formatRedactionPath', () => {
    const path = ['subscriber', 'data', 'first.name', 2, 'x\\y.z', ''];

    expect(parseRedactionPath(formatRedactionPath(path))).toEqual(path);
  });

  it('has no segments for the root', () => {
    expect(parseRedactionPath('')).toEqual([]);
  });
});

describe('resolveHideModes', () => {
  const hideOn = (hide: Partial<ReturnType<typeof resolveDataPrivacySettings>['hide']>) =>
    resolveDataPrivacySettings({ hide: { enabled: true, ...hide } });

  it('hides everything the three options cover when Hide is on with its defaults', () => {
    expect(resolveHideModes(hideOn({}))).toEqual({
      [DataClassEnum.PAYLOAD]: 'all',
      [DataClassEnum.STEP_DATA]: 'all',
      [DataClassEnum.MESSAGE_CONTENT]: 'all',
      [DataClassEnum.SUBSCRIBER_PROFILE]: 'all',
      [DataClassEnum.SUBSCRIBER_CREDENTIALS]: 'all',
      [DataClassEnum.CONTEXT_DATA]: 'visible',
      [DataClassEnum.CONVERSATION_CONTENT]: 'all',
    });
  });

  it('gives payloads and step results the payload mode', () => {
    const sensitive = resolveHideModes(hideOn({ payload: 'sensitive' }));
    const off = resolveHideModes(hideOn({ payload: 'off' }));

    expect([sensitive[DataClassEnum.PAYLOAD], sensitive[DataClassEnum.STEP_DATA]]).toEqual(['sensitive', 'sensitive']);
    expect([off[DataClassEnum.PAYLOAD], off[DataClassEnum.STEP_DATA]]).toEqual(['visible', 'visible']);
  });

  it('shows what an unchecked option covers', () => {
    const modes = resolveHideModes(hideOn({ messageContent: false, subscriber: false }));

    expect(modes[DataClassEnum.MESSAGE_CONTENT]).toBe('visible');
    expect(modes[DataClassEnum.CONVERSATION_CONTENT]).toBe('visible');
    expect(modes[DataClassEnum.SUBSCRIBER_PROFILE]).toBe('visible');
    expect(modes[DataClassEnum.SUBSCRIBER_CREDENTIALS]).toBe('visible');
    expect(modes[DataClassEnum.PAYLOAD]).toBe('all');
  });

  it('shows everything while Hide is off, whatever its options say', () => {
    const modes = resolveHideModes(resolveDataPrivacySettings({ hide: { enabled: false, payload: 'all' } }));

    expect(Object.values(modes).every((mode) => mode === 'visible')).toBe(true);
  });
});

describe('hidesAnything', () => {
  it('is true while any option of Hide hides a class, and false while Hide is off or every option is unchecked', () => {
    const modes = (hide: object) => resolveHideModes(resolveDataPrivacySettings({ hide: { enabled: true, ...hide } }));

    expect(hidesAnything(modes({}))).toBe(true);
    expect(hidesAnything(modes({ payload: 'sensitive', messageContent: false, subscriber: false }))).toBe(true);
    expect(hidesAnything(modes({ payload: 'off', messageContent: false, subscriber: false }))).toBe(false);
    expect(hidesAnything(resolveHideModes(resolveDataPrivacySettings({ hide: { enabled: false } })))).toBe(false);
  });
});

describe('isHiddenValue', () => {
  it('is true only for the hidden value', () => {
    expect(isHiddenValue(HIDDEN_VALUE)).toBe(true);
    expect(isHiddenValue('••••')).toBe(false);
    expect(isHiddenValue('')).toBe(false);
    expect(isHiddenValue(null)).toBe(false);
    expect(isHiddenValue({ value: HIDDEN_VALUE })).toBe(false);
  });
});
