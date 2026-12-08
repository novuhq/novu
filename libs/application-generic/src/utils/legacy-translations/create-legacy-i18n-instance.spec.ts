import { createLegacyI18nInstance } from './create-legacy-i18n-instance';

describe('createLegacyI18nInstance', () => {
  it('resolves v2 `_plural` keys for two-form locales, including underscore locale codes', async () => {
    const instance = await createLegacyI18nInstance({
      resources: {
        en_US: { group: { item: '{{count}} item', item_plural: '{{count}} items' } },
      },
      namespaces: ['group'],
      locale: 'en_US',
      fallbackLng: 'en_US',
    });

    expect(instance.t('group.item', { count: 1 })).toBe('1 item');
    expect(instance.t('group.item', { count: 0 })).toBe('0 items');
    expect(instance.t('group.item', { count: 5 })).toBe('5 items');
    expect(instance.t('group.item')).toBe('{{count}} item');
  });

  it('resolves v2 numeric plural keys for multi-form locales', async () => {
    // i18next 23 + compatibilityJSON v2 used the rule's `numbers` ([1, 2, 5]) as suffixes for ru, not the index.
    const legacy = await createLegacyI18nInstance({
      resources: {
        ru: { group: { file_1: '{{count}} файл', file_2: '{{count}} файла', file_5: '{{count}} файлов' } },
      },
      namespaces: ['group'],
      locale: 'ru',
      fallbackLng: 'ru',
    });

    expect(legacy.t('group.file', { count: 1 })).toBe('1 файл');
    expect(legacy.t('group.file', { count: 3 })).toBe('3 файла');
    expect(legacy.t('group.file', { count: 5 })).toBe('5 файлов');
    expect(legacy.t('group.file', { count: 21 })).toBe('21 файл');
  });

  it('keeps the counts i18next 23 assigned to each legacy form where CLDR now differs', async () => {
    const instance = await createLegacyI18nInstance({
      resources: {
        tr: { group: { item: 'singular', item_plural: 'plural' } },
        he: { group: { item_1: 'one', item_2: 'two', item_20: 'tens', item_21: 'other' } },
      },
      namespaces: ['group'],
      locale: 'tr',
      fallbackLng: 'tr',
    });

    expect(instance.t('group.item', { count: 0 })).toBe('singular');
    expect(instance.t('group.item', { count: 2 })).toBe('plural');
    expect(instance.t('group.item', { lng: 'he', count: 20 })).toBe('tens');
    expect(instance.t('group.item', { lng: 'he', count: 21 })).toBe('other');
  });

  it('does not resolve v4 keys, as i18next 23 with compatibilityJSON v2 did not', async () => {
    const instance = await createLegacyI18nInstance({
      resources: { en: { group: { item_one: 'one (v4)', item: 'one (v2)', item_plural: 'many (v2)' } } },
      namespaces: ['group'],
      locale: 'en',
      fallbackLng: 'en',
    });

    expect(instance.t('group.item', { count: 1 })).toBe('one (v2)');
    expect(instance.t('group.item', { count: 2 })).toBe('many (v2)');
  });

  it('formats dates with date-fns patterns after the format separator', async () => {
    const instance = await createLegacyI18nInstance({
      resources: {
        en: { group: { date: 'Due {{date, yyyy-MM-dd}}', name: 'Hi {{name, uppercase}}' } },
      },
      namespaces: ['group'],
      locale: 'en',
      fallbackLng: 'en',
    });

    expect(instance.t('group.date', { date: '2026-12-08T10:00:00.000Z' })).toBe('Due 2026-12-08');
    // Non-dates were rendered as plain strings on i18next 23, not run through i18next's built-in formatters.
    expect(instance.t('group.name', { name: 'Ada' })).toBe('Hi Ada');
  });

  it('falls back to the fallback locale', async () => {
    const instance = await createLegacyI18nInstance({
      resources: { en: { group: { hello: 'Hello' } } },
      namespaces: ['group'],
      locale: 'de',
      fallbackLng: 'en',
    });

    expect(instance.t('group.hello')).toBe('Hello');
  });
});
