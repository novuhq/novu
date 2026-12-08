/*
 * Plural rules i18next used for `compatibilityJSON: 'v1' | 'v2' | 'v3'` resources, copied from
 * i18next 23.x (MIT, https://github.com/i18next/i18next/blob/v23.7.11/src/PluralResolver.js).
 *
 * i18next 24 removed this table together with the v2 JSON format. We keep it only to translate the
 * legacy v2 plural suffixes customers stored (`key_plural`, `key_2`, `key_5`, ...) into the v4
 * suffixes i18next 26 looks up (`key_one`, `key_few`, `key_other`, ...).
 */

type LegacyPluralRule = {
  /** The legacy suffix number for each plural form, in form order. */
  numbers: number[];
  /** Returns the index of the form (into `numbers`) for a count. */
  plurals: (n: number) => number;
};

const sets: Array<{ lngs: string[]; nr: number[]; fc: number }> = [
  {
    lngs: [
      'ach',
      'ak',
      'am',
      'arn',
      'br',
      'fil',
      'gun',
      'ln',
      'mfe',
      'mg',
      'mi',
      'oc',
      'pt',
      'pt-BR',
      'tg',
      'tl',
      'ti',
      'tr',
      'uz',
      'wa',
    ],
    nr: [1, 2],
    fc: 1,
  },
  {
    lngs: [
      'af',
      'an',
      'ast',
      'az',
      'bg',
      'bn',
      'ca',
      'da',
      'de',
      'dev',
      'el',
      'en',
      'eo',
      'es',
      'et',
      'eu',
      'fi',
      'fo',
      'fur',
      'fy',
      'gl',
      'gu',
      'ha',
      'hi',
      'hu',
      'hy',
      'ia',
      'it',
      'kk',
      'kn',
      'ku',
      'lb',
      'mai',
      'ml',
      'mn',
      'mr',
      'nah',
      'nap',
      'nb',
      'ne',
      'nl',
      'nn',
      'no',
      'nso',
      'pa',
      'pap',
      'pms',
      'ps',
      'pt-PT',
      'rm',
      'sco',
      'se',
      'si',
      'so',
      'son',
      'sq',
      'sv',
      'sw',
      'ta',
      'te',
      'tk',
      'ur',
      'yo',
    ],
    nr: [1, 2],
    fc: 2,
  },
  {
    lngs: [
      'ay',
      'bo',
      'cgg',
      'fa',
      'ht',
      'id',
      'ja',
      'jbo',
      'ka',
      'km',
      'ko',
      'ky',
      'lo',
      'ms',
      'sah',
      'su',
      'th',
      'tt',
      'ug',
      'vi',
      'wo',
      'zh',
    ],
    nr: [1],
    fc: 3,
  },
  { lngs: ['be', 'bs', 'cnr', 'dz', 'hr', 'ru', 'sr', 'uk'], nr: [1, 2, 5], fc: 4 },
  { lngs: ['ar'], nr: [0, 1, 2, 3, 11, 100], fc: 5 },
  { lngs: ['cs', 'sk'], nr: [1, 2, 5], fc: 6 },
  { lngs: ['csb', 'pl'], nr: [1, 2, 5], fc: 7 },
  { lngs: ['cy'], nr: [1, 2, 3, 8], fc: 8 },
  { lngs: ['fr'], nr: [1, 2], fc: 9 },
  { lngs: ['ga'], nr: [1, 2, 3, 7, 11], fc: 10 },
  { lngs: ['gd'], nr: [1, 2, 3, 20], fc: 11 },
  { lngs: ['is'], nr: [1, 2], fc: 12 },
  { lngs: ['jv'], nr: [0, 1], fc: 13 },
  { lngs: ['kw'], nr: [1, 2, 3, 4], fc: 14 },
  { lngs: ['lt'], nr: [1, 2, 10], fc: 15 },
  { lngs: ['lv'], nr: [1, 2, 0], fc: 16 },
  { lngs: ['mk'], nr: [1, 2], fc: 17 },
  { lngs: ['mnk'], nr: [0, 1, 2], fc: 18 },
  { lngs: ['mt'], nr: [1, 2, 11, 20], fc: 19 },
  { lngs: ['or'], nr: [2, 1], fc: 2 },
  { lngs: ['ro'], nr: [1, 2, 20], fc: 20 },
  { lngs: ['sl'], nr: [5, 1, 2, 3], fc: 21 },
  { lngs: ['he', 'iw'], nr: [1, 2, 20, 21], fc: 22 },
];

/* eslint-disable eqeqeq */
const pluralTypes: Record<number, (n: number) => number> = {
  1: (n) => Number(n > 1),
  2: (n) => Number(n != 1),
  3: () => 0,
  4: (n) =>
    Number(n % 10 == 1 && n % 100 != 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2),
  5: (n) => Number(n == 0 ? 0 : n == 1 ? 1 : n == 2 ? 2 : n % 100 >= 3 && n % 100 <= 10 ? 3 : n % 100 >= 11 ? 4 : 5),
  6: (n) => Number(n == 1 ? 0 : n >= 2 && n <= 4 ? 1 : 2),
  7: (n) => Number(n == 1 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2),
  8: (n) => Number(n == 1 ? 0 : n == 2 ? 1 : n != 8 && n != 11 ? 2 : 3),
  9: (n) => Number(n >= 2),
  10: (n) => Number(n == 1 ? 0 : n == 2 ? 1 : n < 7 ? 2 : n < 11 ? 3 : 4),
  11: (n) => Number(n == 1 || n == 11 ? 0 : n == 2 || n == 12 ? 1 : n > 2 && n < 20 ? 2 : 3),
  12: (n) => Number(n % 10 != 1 || n % 100 == 11),
  13: (n) => Number(n !== 0),
  14: (n) => Number(n == 1 ? 0 : n == 2 ? 1 : n == 3 ? 2 : 3),
  15: (n) => Number(n % 10 == 1 && n % 100 != 11 ? 0 : n % 10 >= 2 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2),
  16: (n) => Number(n % 10 == 1 && n % 100 != 11 ? 0 : n !== 0 ? 1 : 2),
  17: (n) => Number(n == 1 || (n % 10 == 1 && n % 100 != 11) ? 0 : 1),
  18: (n) => Number(n == 0 ? 0 : n == 1 ? 1 : 2),
  19: (n) => Number(n == 1 ? 0 : n == 0 || (n % 100 > 1 && n % 100 < 11) ? 1 : n % 100 > 10 && n % 100 < 20 ? 2 : 3),
  20: (n) => Number(n == 1 ? 0 : n == 0 || (n % 100 > 0 && n % 100 < 20) ? 1 : 2),
  21: (n) => Number(n % 100 == 1 ? 1 : n % 100 == 2 ? 2 : n % 100 == 3 || n % 100 == 4 ? 3 : 0),
  22: (n) => Number(n == 1 ? 0 : n == 2 ? 1 : (n < 0 || n > 10) && n % 10 == 0 ? 2 : 3),
};
/* eslint-enable eqeqeq */

const rules: Record<string, LegacyPluralRule> = {};
for (const set of sets) {
  for (const lng of set.lngs) {
    rules[lng] = { numbers: set.nr, plurals: pluralTypes[set.fc] };
  }
}

/** Mirrors i18next 23's `getCleanedCode` + `getRule`: `en_US` → `en-US` → `en`. */
export function getLegacyPluralRule(code: string): LegacyPluralRule | undefined {
  const cleaned = code.replace('_', '-');

  return rules[cleaned] || rules[cleaned.split('-')[0].toLowerCase()];
}

/**
 * The suffix i18next 23 appended for `compatibilityJSON: 'v2'` (with the default `simplifyPluralSuffix: true`
 * and `pluralSeparator: '_'`): `''` / `'_plural'` for two-form languages whose first form is `1`, otherwise
 * `_<number>` from the rule's `numbers`.
 */
export function getLegacyV2Suffix(rule: LegacyPluralRule, count: number): string {
  const number = rule.numbers[rule.plurals(Math.abs(count))];

  if (rule.numbers.length === 2 && rule.numbers[0] === 1) {
    if (number === 2) return '_plural';
    if (number === 1) return '';
  }

  return `_${number}`;
}
