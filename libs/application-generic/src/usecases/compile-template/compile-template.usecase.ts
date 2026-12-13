import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { FeatureFlagsKeysEnum, HandlebarHelpersEnum } from '@novu/shared';
import { format } from 'date-fns';
import Handlebars from 'handlebars';
import type { i18n } from 'i18next';
import { FeatureFlagsService } from '../../services/feature-flags';
import { getObjectIdCreatedAt } from '../../utils/object-id-created-at';
import { CompileTemplateCommand, CompileTemplateContext } from './compile-template.command';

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
  // The built-in `log` helper writes its arguments (subscriber data, payload) to the process output.
  log: false,
};

/*
 * Loops multiply: three nested `#each` over a 150-item array run 3.4M iterations from a 73-byte template,
 * and rendering is synchronous. These cap the work one render may do. Output is counted per iteration,
 * so the output of a nested loop counts once for each loop around it.
 */
const MAX_EACH_ITERATIONS = 100_000;
const MAX_EACH_OUTPUT_LENGTH = 10_000_000;

function limitEachHelper(handlebars: typeof Handlebars) {
  const builtInEach = handlebars.helpers.each;
  let iterations = 0;
  let outputLength = 0;

  handlebars.registerHelper(
    'each',
    function (this: TemplateValue, context: TemplateValue, options?: Handlebars.HelperOptions) {
      // A bare `{{#each}}` passes no options; the built-in helper rejects it with its own error.
      const fn = options?.fn;
      if (!options || typeof fn !== 'function') {
        return builtInEach.call(this, context, options);
      }

      const countedFn = (...args: Parameters<Handlebars.TemplateDelegate>) => {
        iterations += 1;
        if (iterations > MAX_EACH_ITERATIONS) {
          throw new Error(`Template exceeds the limit of ${MAX_EACH_ITERATIONS} loop iterations`);
        }

        const output = fn(...args);
        outputLength += output.length;
        if (outputLength > MAX_EACH_OUTPUT_LENGTH) {
          throw new Error(`Template loops exceed the limit of ${MAX_EACH_OUTPUT_LENGTH} characters of output`);
        }

        return output;
      };

      return builtInEach.call(this, context, { ...options, fn: countedFn });
    }
  );
}

function createHandlebarsInstance(i18next?: i18n) {
  const handlebars = Handlebars.create();

  /*
   * No partials are registered, so `{{#*inline}}` is the only way a template can define one, and a partial
   * that calls itself recurses with no loop for the budget above to count.
   */
  handlebars.unregisterDecorator('inline');
  limitEachHelper(handlebars);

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
    // No prototype: a group named `constructor` or `__proto__` must not resolve to an inherited value.
    const map: Record<string, unknown[]> = Object.create(null);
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

/** Thrown when Handlebars rendering is turned off for the organization. Wrappers rethrow it as is. */
export class HandlebarsDisabledException extends ForbiddenException {}

const HANDLEBARS_DISABLED_FLAGS = {
  preview: FeatureFlagsKeysEnum.IS_V1_CONTENT_TEMPLATES_PREVIEW_DISABLED,
  runtime: FeatureFlagsKeysEnum.IS_V1_CONTENT_TEMPLATES_RUNTIME_DISABLED,
} as const;

const HANDLEBARS_DISABLED_MESSAGES = {
  preview: 'Legacy (v1) template previews are disabled for this organization',
  runtime: 'Legacy (v1) templates are disabled for this organization',
} as const;

/**
 * Whether Handlebars rendering is turned off for the organization. The organization's creation time comes from
 * its ObjectId (no database read), so a LaunchDarkly rule on `organization.createdAt` can target organizations
 * created after a cutoff. Both flags default to off, so editions without LaunchDarkly are unaffected.
 */
export async function isHandlebarsDisabled(
  featureFlagsService: FeatureFlagsService,
  context: CompileTemplateContext
): Promise<boolean> {
  return featureFlagsService.getFlag({
    key: HANDLEBARS_DISABLED_FLAGS[context.source],
    defaultValue: false,
    organization: {
      _id: context.organizationId,
      createdAt: getObjectIdCreatedAt(context.organizationId),
    },
  });
}

/**
 * The single place Handlebars templates are rendered. Every render names its organization and source, and is
 * refused when Handlebars is turned off for that organization.
 */
@Injectable()
export class CompileTemplate {
  constructor(private featureFlagsService: FeatureFlagsService) {}

  async assertAllowed(context: CompileTemplateContext): Promise<void> {
    if (!context?.organizationId) {
      throw new BadRequestException('Template render context is missing the organization');
    }

    if (await isHandlebarsDisabled(this.featureFlagsService, context)) {
      throw new HandlebarsDisabledException(HANDLEBARS_DISABLED_MESSAGES[context.source]);
    }
  }

  async execute(
    command: CompileTemplateCommand,
    // we need i18nInstance outside the command on order to avoid command serialization on it.
    i18nInstance?: i18n
  ): Promise<string> {
    await this.assertAllowed(command.context);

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
