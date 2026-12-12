import { BadRequestException, Injectable } from '@nestjs/common';
import { HandlebarHelpersEnum } from '@novu/shared';
import { format } from 'date-fns';
import Handlebars from 'handlebars';
import type { i18n } from 'i18next';
import { CompileTemplateCommand } from './compile-template.command';

const assertResult = (condition: boolean, options) => {
  const fn = condition ? options.fn : options.inverse;

  return typeof fn === 'function' ? fn(this) : condition;
};

const UNSAFE_PROPERTY_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

type TemplateValue = string | number | boolean | bigint | object | null | undefined;

const getSafeProperty = (item: unknown, property: unknown): TemplateValue => {
  if (item === null || typeof item !== 'object') {
    return undefined;
  }

  if (typeof property !== 'string' && typeof property !== 'number') {
    return undefined;
  }

  const key = String(property);
  if (UNSAFE_PROPERTY_KEYS.has(key)) {
    return undefined;
  }

  if (!Object.prototype.hasOwnProperty.call(item, key)) {
    return undefined;
  }

  const value = (item as Record<string, TemplateValue>)[key];

  if (typeof value === 'function') {
    return undefined;
  }

  return value;
};

const KNOWN_HELPERS: Record<string, boolean> = {
  json: true,
  ...Object.values(HandlebarHelpersEnum).reduce<Record<string, boolean>>((acc, name) => {
    acc[name] = true;

    return acc;
  }, {}),
};

function createHandlebarsInstance(i18next?: i18n) {
  const handlebars = Handlebars.create();

  handlebars.registerHelper('json', (context) => JSON.stringify(context));

  if (i18next) {
    handlebars.registerHelper(HandlebarHelpersEnum.I18N, function (key, { hash, data, fn }) {
      const options = {
        ...data.root.i18next,
        ...hash,
        returnObjects: false,
      };

      const replace = (options.replace = {
        // @ts-expect-error
        ...this,
        ...options.replace,
        ...hash,
      });
      delete replace.i18next; // may creep in if this === data.root

      if (fn) {
        options.defaultValue = fn(replace);
      }

      return new handlebars.SafeString(i18next.t(key, options) as string);
    });
  }

  handlebars.registerHelper(HandlebarHelpersEnum.EQUALS, function (arg1, arg2, options) {
    // @ts-expect-error
    return arg1 == arg2 ? options.fn(this) : options.inverse(this);
  });

  handlebars.registerHelper(HandlebarHelpersEnum.TITLECASE, (value) =>
    value
      ?.split(' ')
      .map((letter) => letter.charAt(0).toUpperCase() + letter.slice(1).toLowerCase())
      .join(' ')
  );

  handlebars.registerHelper(HandlebarHelpersEnum.UPPERCASE, (value) => value?.toUpperCase());

  handlebars.registerHelper(HandlebarHelpersEnum.LOWERCASE, (value) => value?.toLowerCase());

  handlebars.registerHelper(HandlebarHelpersEnum.PLURALIZE, (number, single, plural) =>
    number === 1 ? single : plural
  );

  handlebars.registerHelper(HandlebarHelpersEnum.DATEFORMAT, (date, dateFormat) => {
    // Format date if parameters are valid
    if (date && dateFormat && !Number.isNaN(Date.parse(date))) {
      return format(new Date(date), dateFormat);
    }

    return date;
  });

  handlebars.registerHelper(HandlebarHelpersEnum.GROUP_BY, (array, property) => {
    if (!Array.isArray(array)) return [];
    const map = {};
    array.forEach((item) => {
      const value = getSafeProperty(item, property);
      if (value) {
        const key = String(value);
        if (!map[key]) {
          map[key] = [item];
        } else {
          map[key].push(item);
        }
      }
    });

    const result = [];
    for (const [key, value] of Object.entries(map)) {
      result.push({ key, items: value });
    }

    return result;
  });

  handlebars.registerHelper(HandlebarHelpersEnum.UNIQUE, (array, property) => {
    if (!Array.isArray(array)) return '';

    return array
      .map((item) => {
        const value = getSafeProperty(item, property);
        if (value) {
          return value;
        }
      })
      .filter((value, index, self) => self.indexOf(value) === index);
  });

  handlebars.registerHelper(HandlebarHelpersEnum.SORT_BY, (array, property) => {
    if (!Array.isArray(array)) return '';
    if (!property) return array.sort();

    return array.sort((a, b) => {
      const _x = getSafeProperty(a, property);
      const _y = getSafeProperty(b, property);

      return _x < _y ? -1 : _x > _y ? 1 : 0;
    });
  });

  // based on: https://gist.github.com/DennyLoko/61882bc72176ca74a0f2
  handlebars.registerHelper(HandlebarHelpersEnum.NUMBERFORMAT, (number, options) => {
    if (Number.isNaN(Number(number))) {
      return number;
    }

    const decimalLength = options.hash.decimalLength || 2;
    const thousandsSep = options.hash.thousandsSep || ',';
    const decimalSep = options.hash.decimalSep || '.';

    const value = parseFloat(number);

    const re = `\\d(?=(\\d{3})+${decimalLength > 0 ? '\\D' : '$'})`;

    const num = value.toFixed(Math.max(0, ~~decimalLength));

    return (decimalSep ? num.replace('.', decimalSep) : num).replace(new RegExp(re, 'g'), `$&${thousandsSep}`);
  });

  handlebars.registerHelper(HandlebarHelpersEnum.GT, (arg1, arg2, options) => assertResult(arg1 > arg2, options));

  handlebars.registerHelper(HandlebarHelpersEnum.GTE, (arg1, arg2, options) => assertResult(arg1 >= arg2, options));

  handlebars.registerHelper(HandlebarHelpersEnum.LT, (arg1, arg2, options) => assertResult(arg1 < arg2, options));

  handlebars.registerHelper(HandlebarHelpersEnum.LTE, (arg1, arg2, options) => assertResult(arg1 <= arg2, options));

  handlebars.registerHelper(HandlebarHelpersEnum.EQ, (arg1, arg2, options) => assertResult(arg1 === arg2, options));

  handlebars.registerHelper(HandlebarHelpersEnum.NE, (arg1, arg2, options) => assertResult(arg1 !== arg2, options));

  return handlebars;
}

@Injectable()
export class CompileTemplate {
  async execute(
    command: CompileTemplateCommand,
    // we need i18nInstance outside the command on order to avoid command serialization on it.
    i18nInstance?: i18n
  ): Promise<string> {
    const templateContent = command.template || '';

    // handlebars.compile() also accepts a pre-parsed AST object; user input must only ever reach it as a string.
    if (typeof templateContent !== 'string') {
      throw new BadRequestException('Template content must be a string');
    }

    let result = '';
    try {
      const handlebars = createHandlebarsInstance(i18nInstance);
      const template = handlebars.compile(templateContent, {
        knownHelpers: KNOWN_HELPERS,
        knownHelpersOnly: true,
      });

      result = template(command.data, {});
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : undefined;
      throw new BadRequestException(message || `Handlebars message content could not be generated ${e}`);
    }

    return result.replace(/&#x27;/g, "'");
  }
}
