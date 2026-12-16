import { DataClassEnum, type DataPrivacySettings, resolveDataPrivacySettings } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { resolveHiddenData } from './hidden-data';

function settings(hide: Partial<DataPrivacySettings['hide']>): DataPrivacySettings {
  const resolved = resolveDataPrivacySettings(undefined);

  return { ...resolved, hide: { ...resolved.hide, ...hide } };
}

describe('resolveHiddenData', () => {
  it('hides nothing without settings', () => {
    const { isRestricted, modes } = resolveHiddenData(undefined);

    expect(isRestricted).toBe(false);
    expect(Object.values(modes).every((mode) => mode === 'visible')).toBe(true);
  });

  it('hides nothing while Hide is off', () => {
    expect(resolveHiddenData(settings({ enabled: false })).isRestricted).toBe(false);
  });

  it('hides nothing with Hide on and every option unchecked, as the API decides', () => {
    const hidden = resolveHiddenData(
      settings({ enabled: true, payload: 'off', messageContent: false, subscriber: false })
    );

    expect(hidden.isRestricted).toBe(false);
  });

  it('hides only the classes of the checked options', () => {
    const { isRestricted, modes } = resolveHiddenData(
      settings({ enabled: true, payload: 'sensitive', messageContent: false, subscriber: true })
    );

    expect(isRestricted).toBe(true);
    expect(modes[DataClassEnum.SUBSCRIBER_PROFILE]).toBe('all');
    expect(modes[DataClassEnum.PAYLOAD]).toBe('sensitive');
    expect(modes[DataClassEnum.MESSAGE_CONTENT]).toBe('visible');
  });
});
