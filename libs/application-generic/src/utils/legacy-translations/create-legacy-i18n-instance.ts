import { format as formatDate } from 'date-fns';
import i18next, { type FormatterModule, type i18n } from 'i18next';
import { getLegacyPluralRule, getLegacyV2Suffix } from './legacy-plural-rules';

/*
 * v1 translation groups were written for i18next 23 with `compatibilityJSON: 'v2'` and a custom
 * `interpolation.format` that formats dates with date-fns. i18next 26 dropped both: it only reads v4 plural
 * keys (`key_one`, `key_other`) and ignores `interpolation.format` in favour of its own Intl formatter.
 * The instance built here keeps stored v1 translations rendering exactly as they did on i18next 23.
 */

/**
 * `{{createdAt, yyyy-MM-dd}}` → date-fns `format`. Anything else is rendered as a string, exactly like the
 * `interpolation.format` function the v1 translation path passed to i18next 23.
 */
export const legacyDateFormatter: FormatterModule = {
  type: 'formatter',
  init() {},
  add() {},
  addCached() {},
  format(value, formatting) {
    if (value && formatting && !Number.isNaN(Date.parse(value))) {
      return formatDate(new Date(value), formatting);
    }

    return String(value ?? '');
  },
};

/**
 * Makes `t(key, { count })` look up the v2 plural keys (`key`, `key_plural`, `key_2`, `key_5`, ...) i18next 23
 * resolved with `compatibilityJSON: 'v2'`, instead of the v4 keys. The resolver object is shared by the
 * instance's translator, so overriding its `getSuffix` is enough. Without a count, lookups are unchanged.
 */
function useLegacyV2PluralSuffixes(instance: i18n) {
  instance.services.pluralResolver.getSuffix = (code: string, count: number): string => {
    const rule = getLegacyPluralRule(code);

    return rule ? getLegacyV2Suffix(rule, count) : '';
  };
}

/**
 * Builds the i18next instance for v1 translation groups (the `{{i18n "group.key"}}` handlebars helper).
 */
export async function createLegacyI18nInstance({
  resources,
  namespaces,
  locale,
  fallbackLng,
}: {
  resources: Record<string, Record<string, unknown>>;
  namespaces: string[];
  locale: string;
  fallbackLng: string | undefined;
}): Promise<i18n> {
  const instance = i18next.createInstance().use(legacyDateFormatter);

  await instance.init({
    resources,
    ns: namespaces,
    defaultNS: false,
    nsSeparator: '.',
    lng: locale,
    fallbackLng,
    interpolation: {
      formatSeparator: ',',
    },
  });

  useLegacyV2PluralSuffixes(instance);

  return instance;
}
