import type { Format } from 'ajv';
import addFormats from 'ajv-formats';

type SchemaObject = { [keyword: string]: unknown };
type SubSchema = SchemaObject | boolean;
type DataObject = Record<string, unknown>;

type SchemaError = { instancePath: string; message?: string };

/** The part of Ajv's `ValidateFunction` that the validator uses. It mutates the data, and `errors` is for the last call. */
export type SchemaValidateFunction<T = unknown> = {
  (data: unknown): data is T;
  errors?: SchemaError[] | null;
};

type Context = {
  errors: SchemaError[];
  /**
   * Inside `anyOf`, `oneOf`, `not`, `if`, `contains`, `propertyNames` and `additionalProperties`, where a failure
   * doesn't fail the whole schema. Ajv keeps the errors of every branch there, and doesn't apply defaults.
   */
  composite: boolean;
};

type Group = { applies: (data: unknown) => boolean; keywords: string[] };

const isObject = (data: unknown): data is DataObject =>
  typeof data === 'object' && data !== null && !Array.isArray(data);

/** Objects and arrays, whose items are reached with their index as the key. */
const isIndexable = (data: unknown): data is DataObject => typeof data === 'object' && data !== null;

const TYPE_CHECKS: Record<string, (data: unknown) => boolean> = {
  string: (data) => typeof data === 'string',
  number: (data) => typeof data === 'number',
  integer: (data) => typeof data === 'number' && !(data % 1) && !Number.isNaN(data),
  boolean: (data) => typeof data === 'boolean',
  null: (data) => data === null,
  array: Array.isArray,
  object: isObject,
};

/** Keywords in the order Ajv runs them, which decides the error that is reported when several keywords fail. */
const ANY_TYPE_KEYWORDS = ['$ref', 'const', 'enum', 'not', 'anyOf', 'oneOf', 'allOf', 'if'];
const TYPE_GROUPS: Record<string, Group> = {
  number: {
    applies: TYPE_CHECKS.number,
    keywords: ['maximum', 'minimum', 'exclusiveMaximum', 'exclusiveMinimum', 'multipleOf', 'format'],
  },
  string: {
    applies: TYPE_CHECKS.string,
    keywords: [
      'maxLength',
      'minLength',
      'pattern',
      'format',
      'formatMaximum',
      'formatMinimum',
      'formatExclusiveMaximum',
      'formatExclusiveMinimum',
    ],
  },
  array: {
    applies: TYPE_CHECKS.array,
    keywords: ['maxItems', 'minItems', 'additionalItems', 'items', 'contains', 'uniqueItems'],
  },
  object: {
    applies: TYPE_CHECKS.object,
    keywords: [
      'maxProperties',
      'minProperties',
      'required',
      'propertyNames',
      'additionalProperties',
      'dependencies',
      'properties',
      'patternProperties',
    ],
  },
};
const RULE_KEYWORDS = new Set([
  ...ANY_TYPE_KEYWORDS,
  'type',
  'nullable',
  'then',
  'else',
  ...Object.values(TYPE_GROUPS).flatMap(({ keywords }) => keywords),
]);

const COMPARISONS: Record<string, { symbol: string; passes: (difference: number) => boolean }> = {
  maximum: { symbol: '<=', passes: (difference) => difference <= 0 },
  minimum: { symbol: '>=', passes: (difference) => difference >= 0 },
  exclusiveMaximum: { symbol: '<', passes: (difference) => difference < 0 },
  exclusiveMinimum: { symbol: '>', passes: (difference) => difference > 0 },
};
const FORMAT_COMPARISONS: Record<string, keyof typeof COMPARISONS> = {
  formatMaximum: 'maximum',
  formatMinimum: 'minimum',
  formatExclusiveMaximum: 'exclusiveMaximum',
  formatExclusiveMinimum: 'exclusiveMinimum',
};

const ownKeys = (value: unknown): string[] => Object.keys(value ?? {}).filter((key) => key !== '__proto__');

const hasOwn = (value: unknown, key: string): boolean => Object.prototype.hasOwnProperty.call(value ?? {}, key);

const isAlwaysValid = (schema: SubSchema): boolean =>
  typeof schema === 'boolean' ? schema : !Object.keys(schema).some((key) => RULE_KEYWORDS.has(key));

const hasAnyKeyword = (schema: SchemaObject, keywords: string[]): boolean =>
  keywords.some((keyword) => schema[keyword] !== undefined);

const assignDefaults = (schema: SchemaObject, data: unknown): void => {
  if (!isIndexable(data)) return;

  const subSchemas = Array.isArray(data) ? (Array.isArray(schema.items) ? schema.items : []) : schema.properties;
  for (const key of ownKeys(subSchemas)) {
    const subSchema = isIndexable(subSchemas) ? subSchemas[key] : undefined;
    const defaultValue = isObject(subSchema) ? subSchema.default : undefined;
    if (defaultValue !== undefined && data[key] === undefined) {
      data[key] = JSON.parse(JSON.stringify(defaultValue));
    }
  }
};

const childPath = (path: string, key: string | number): string =>
  `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;

const isEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isEqual(item, b[index]));
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);

    return keys.length === Object.keys(b).length && keys.every((key) => hasOwn(b, key) && isEqual(a[key], b[key]));
  }

  return false;
};

/** Compares numbers without subtracting them, so infinite values stay comparable. */
const compareNumbers = (a: number, b: number): number => (a === b ? 0 : a > b ? 1 : a < b ? -1 : Number.NaN);

const getTypes = (schema: SchemaObject): string[] => {
  const types = (Array.isArray(schema.type) ? [...schema.type] : schema.type ? [schema.type] : []) as string[];
  const unknownType = types.find((type) => !hasOwn(TYPE_CHECKS, type));
  if (unknownType !== undefined) {
    throw new Error(`type must be JSONType or JSONType[]: ${types.join(',')}`);
  }
  if (schema.nullable === true && !types.includes('null')) {
    types.push('null');
  }

  return types;
};

const getFormat = (name: string): Format | undefined => {
  try {
    return addFormats.get(name as Parameters<typeof addFormats.get>[0]);
  } catch {
    // Ajv ignores formats it doesn't know when `strict` is off.
    return undefined;
  }
};

const matchesFormat = (name: string, data: unknown): boolean => {
  const format = getFormat(name);
  if (format === undefined || typeof format === 'boolean') return true;

  const definition = typeof format === 'object' && !(format instanceof RegExp) ? format : { validate: format };
  const type = ('type' in definition && definition.type) || 'string';
  if (typeof data !== type) return true;

  const { validate } = definition;
  if (validate instanceof RegExp) return validate.test(data as string);

  return typeof validate === 'function' ? !!(validate as (value: unknown) => unknown)(data) : true;
};

const containsRef = (schema: unknown): boolean =>
  Array.isArray(schema)
    ? schema.some(containsRef)
    : isObject(schema) && Object.entries(schema).some(([key, value]) => key === '$ref' || containsRef(value));

/**
 * Ajv reports the later duplicate first when the items are primitives, and the earlier one first otherwise.
 */
const findDuplicateItems = (items: unknown[], itemSchema: unknown): [number, number] | undefined => {
  const itemTypes = isObject(itemSchema) ? getTypes(itemSchema) : [];
  const onlyPrimitives = itemTypes.length > 0 && !itemTypes.includes('object') && !itemTypes.includes('array');

  if (onlyPrimitives) {
    const lastSeen = new Map<unknown, number>();
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (!itemTypes.some((type) => TYPE_CHECKS[type](items[i]))) continue;
      const duplicate = lastSeen.get(items[i]);
      if (duplicate !== undefined) return [duplicate, i];
      lastSeen.set(items[i], i);
    }

    return undefined;
  }

  for (let i = items.length - 1; i > 0; i -= 1) {
    for (let j = i - 1; j >= 0; j -= 1) {
      if (isEqual(items[i], items[j])) return [j, i];
    }
  }

  return undefined;
};

/**
 * Validates data by walking the JSON schema, for runtimes that block code generation from strings (`new Function`),
 * such as Cloudflare Workers. Ajv can only compile schemas to code, so it can't run there.
 *
 * It behaves like Ajv with the options of `JsonSchemaValidator` (`useDefaults: true`, `removeAdditional: 'failing'`,
 * `strict: false`): same draft-07 keywords, formats, error order, paths and messages. `json-schema.interpreter.test.ts`
 * compares both. The differences are:
 * - an invalid schema or an unresolvable `$ref` only throws when the validation reaches it.
 * - `contains` always rejects an empty array, as the specification says. Ajv accepts it in some schemas.
 * - `$ref` supports JSON pointers, `$anchor`s and `$id`s inside the same schema, without resolving relative URLs.
 */
export const createSchemaInterpreter = (rootSchema: object): SchemaValidateFunction => {
  const patterns = new Map<string, RegExp>();

  const matchesPattern = (pattern: string, value: string): boolean => {
    let regExp = patterns.get(pattern);
    if (!regExp) {
      regExp = new RegExp(pattern, 'u');
      patterns.set(pattern, regExp);
    }

    return regExp.test(value);
  };

  let schemasById: Map<string, SchemaObject> | undefined;

  const getSchemaById = (id: string): SchemaObject | undefined => {
    if (!schemasById) {
      const byId = new Map<string, SchemaObject>();
      const collect = (value: unknown): void => {
        if (Array.isArray(value)) {
          value.forEach(collect);
        } else if (isObject(value)) {
          if (typeof value.$id === 'string') byId.set(value.$id.replace(/#$/, ''), value);
          if (typeof value.$anchor === 'string') byId.set(`#${value.$anchor}`, value);
          Object.values(value).forEach(collect);
        }
      };
      collect(rootSchema);
      schemasById = byId;
    }

    return schemasById.get(id);
  };

  const findRef = (ref: string): SubSchema | undefined => {
    const [base, fragment = ''] = ref.split('#');
    if (fragment !== '' && !fragment.startsWith('/')) return getSchemaById(`#${fragment}`);

    let schema: unknown = base === '' ? rootSchema : getSchemaById(base);
    // Ajv resolves `#/` to the root, not to a member with an empty name.
    for (const segment of fragment.split('/').filter((part, index) => index > 0 && (part !== '' || index > 1))) {
      const key = decodeURIComponent(segment).replace(/~1/g, '/').replace(/~0/g, '~');
      schema = isIndexable(schema) && hasOwn(schema, key) ? schema[key] : undefined;
    }

    return isObject(schema) || typeof schema === 'boolean' ? schema : undefined;
  };

  const resolveRef = (ref: string): SubSchema => {
    const schema = findRef(ref);
    if (typeof schema === 'boolean') return schema;
    if (!schema) throw new Error(`can't resolve reference ${ref}`);

    const isOnlyRef = Object.keys(schema).every((key) => key === '$ref' || !RULE_KEYWORDS.has(key));

    return typeof schema.$ref === 'string' && isOnlyRef ? resolveRef(schema.$ref) : schema;
  };

  const fail = (context: Context, path: string, message: string): false => {
    if (!context.composite) context.errors.length = 0;
    context.errors.push({ instancePath: path, message });

    return false;
  };

  /** Reports the failure of a keyword next to the errors of its branches. */
  const failWithBranches = (context: Context, path: string, message: string): false => {
    context.errors.push({ instancePath: path, message });

    return false;
  };

  /** Validates a branch whose failure doesn't fail the whole schema. */
  const validateBranch = (context: Context, schema: SubSchema, data: unknown, path: string): boolean =>
    validate({ errors: context.errors, composite: true }, schema, data, path);

  /** Validates a branch and drops its errors. */
  const testBranch = (schema: SubSchema, data: unknown, path: string): boolean =>
    validate({ errors: [], composite: true }, schema, data, path);

  const validateRef = (context: Context, ref: string, data: unknown, path: string): boolean => {
    const schema = resolveRef(ref);
    // Ajv inlines a referenced schema without refs, and compiles any other to a function that applies defaults again.
    if (!containsRef(schema)) return validate(context, schema, data, path);

    const refContext: Context = { errors: [], composite: false };
    const valid = validate(refContext, schema, data, path);
    if (!valid) context.errors.push(...refContext.errors);

    return valid;
  };

  const validateAnyOf = (context: Context, schemas: SubSchema[], data: unknown, path: string): boolean => {
    if (schemas.some(isAlwaysValid)) return true;

    const errorCount = context.errors.length;
    if (schemas.some((schema) => validateBranch(context, schema, data, path))) {
      context.errors.length = errorCount;

      return true;
    }

    return failWithBranches(context, path, 'must match a schema in anyOf');
  };

  const validateOneOf = (context: Context, schemas: SubSchema[], data: unknown, path: string): boolean => {
    const errorCount = context.errors.length;
    let matches = 0;
    for (const schema of schemas) {
      if (validateBranch(context, schema, data, path)) matches += 1;
      if (matches > 1) break;
    }
    if (matches === 1) {
      context.errors.length = errorCount;

      return true;
    }

    return failWithBranches(context, path, 'must match exactly one schema in oneOf');
  };

  const validateIf = (context: Context, schema: SchemaObject, data: unknown, path: string): boolean => {
    const hasClause = (keyword: string) =>
      schema[keyword] !== undefined && !isAlwaysValid(schema[keyword] as SubSchema);
    if (!hasClause('then') && !hasClause('else')) return true;

    const clause = testBranch(schema.if as SubSchema, data, path) ? 'then' : 'else';
    if (!hasClause(clause) || validate(context, schema[clause] as SubSchema, data, path)) return true;

    return context.composite ? failWithBranches(context, path, `must match "${clause}" schema`) : false;
  };

  const validateAdditionalProperties = (schema: SchemaObject, data: DataObject, path: string): void => {
    const additional = schema.additionalProperties as SubSchema;
    if (isAlwaysValid(additional)) return;

    const propertyPatterns = ownKeys(schema.patternProperties);
    for (const key of Object.keys(data)) {
      const isDefined =
        hasOwn(schema.properties, key) || propertyPatterns.some((pattern) => matchesPattern(pattern, key));
      if (!isDefined && (additional === false || !testBranch(additional, data[key], childPath(path, key)))) {
        delete data[key];
      }
    }
  };

  const validateDependencies = (
    context: Context,
    dependencies: Record<string, string[] | SubSchema>,
    data: DataObject,
    path: string
  ): boolean => {
    const properties = ownKeys(dependencies);
    const isPresent = (property: string) => data[property] !== undefined;

    for (const property of properties.filter(isPresent)) {
      const required = dependencies[property];
      if (Array.isArray(required) && required.some((key) => !isPresent(key))) {
        const noun = required.length === 1 ? 'property' : 'properties';

        return fail(context, path, `must have ${noun} ${required.join(', ')} when property ${property} is present`);
      }
    }

    // A schema can add a default that activates a later one, so check each property when its turn comes.
    return properties.every((property) => {
      const dependency = dependencies[property];

      return Array.isArray(dependency) || !isPresent(property) || validate(context, dependency, data, path);
    });
  };

  const validateItems = (context: Context, schema: SchemaObject, data: unknown[], path: string): boolean => {
    const { items } = schema;
    if (Array.isArray(items)) {
      return items.every(
        (item, index) => index >= data.length || validate(context, item, data[index], childPath(path, index))
      );
    }

    return data.every((item, index) => validate(context, items as SubSchema, item, childPath(path, index)));
  };

  const validateAdditionalItems = (context: Context, schema: SchemaObject, data: unknown[], path: string): boolean => {
    const { items } = schema;
    if (!Array.isArray(items) || data.length <= items.length) return true;
    if (schema.additionalItems === false) {
      return fail(context, path, `must NOT have more than ${items.length} items`);
    }

    return data.every(
      (item, index) =>
        index < items.length || validate(context, schema.additionalItems as SubSchema, item, childPath(path, index))
    );
  };

  const validateFormatLimit = (
    context: Context,
    schema: SchemaObject,
    keyword: string,
    data: string,
    path: string
  ): boolean => {
    const format = typeof schema.format === 'string' ? getFormat(schema.format) : undefined;
    if (format === undefined || typeof format === 'boolean') return true;

    const compare = typeof format === 'object' && 'compare' in format ? format.compare : undefined;
    if (typeof compare !== 'function') {
      throw new Error(`"${keyword}": format "${schema.format}" does not define "compare" function`);
    }

    const { symbol, passes } = COMPARISONS[FORMAT_COMPARISONS[keyword]];
    const difference = (compare as (a: string, b: string) => number | undefined)(data, schema[keyword] as string);

    return (
      // `compare` returns `undefined` for a value it can't parse, which Ajv lets through.
      difference === undefined || passes(difference) || fail(context, path, `should be ${symbol} ${schema[keyword]}`)
    );
  };

  const validateKeyword = (
    context: Context,
    schema: SchemaObject,
    keyword: string,
    data: unknown,
    path: string
  ): boolean => {
    const value = schema[keyword];
    const check = (passes: boolean, message: string): boolean => passes || fail(context, path, message);

    switch (keyword) {
      case '$ref':
        return validateRef(context, value as string, data, path);
      case 'const':
        return check(isEqual(data, value), 'must be equal to constant');
      case 'enum':
        return check(
          (value as unknown[]).some((allowed) => isEqual(data, allowed)),
          'must be equal to one of the allowed values'
        );
      case 'not':
        return check(!testBranch(value as SubSchema, data, path), 'must NOT be valid');
      case 'anyOf':
        return validateAnyOf(context, value as SubSchema[], data, path);
      case 'oneOf':
        return validateOneOf(context, value as SubSchema[], data, path);
      case 'allOf':
        return (value as SubSchema[]).every((subSchema) => validate(context, subSchema, data, path));
      case 'if':
        return validateIf(context, schema, data, path);

      case 'maximum':
      case 'minimum':
      case 'exclusiveMaximum':
      case 'exclusiveMinimum': {
        const { symbol, passes } = COMPARISONS[keyword];

        return check(passes(compareNumbers(data as number, value as number)), `must be ${symbol} ${value}`);
      }
      case 'multipleOf': {
        const quotient = (data as number) / (value as number);

        return check(value !== 0 && quotient === parseInt(String(quotient), 10), `must be multiple of ${value}`);
      }

      case 'maxLength':
        return check([...(data as string)].length <= (value as number), `must NOT have more than ${value} characters`);
      case 'minLength':
        return check([...(data as string)].length >= (value as number), `must NOT have fewer than ${value} characters`);
      case 'pattern':
        return check(matchesPattern(value as string, data as string), `must match pattern "${value}"`);
      case 'format':
        return check(matchesFormat(value as string, data), `must match format "${value}"`);
      case 'formatMaximum':
      case 'formatMinimum':
      case 'formatExclusiveMaximum':
      case 'formatExclusiveMinimum':
        return validateFormatLimit(context, schema, keyword, data as string, path);

      case 'maxItems':
        return check((data as unknown[]).length <= (value as number), `must NOT have more than ${value} items`);
      case 'minItems':
        return check((data as unknown[]).length >= (value as number), `must NOT have fewer than ${value} items`);
      case 'additionalItems':
        return validateAdditionalItems(context, schema, data as unknown[], path);
      case 'items':
        return validateItems(context, schema, data as unknown[], path);
      case 'contains': {
        const errorCount = context.errors.length;
        const contains = (data as unknown[]).some((item, index) =>
          validateBranch(context, value as SubSchema, item, childPath(path, index))
        );
        if (contains) context.errors.length = errorCount;

        return check(contains, 'must contain at least 1 valid item(s)');
      }
      case 'uniqueItems': {
        const duplicate = value ? findDuplicateItems(data as unknown[], schema.items) : undefined;

        return check(
          !duplicate,
          `must NOT have duplicate items (items ## ${duplicate?.[0]} and ${duplicate?.[1]} are identical)`
        );
      }

      case 'maxProperties':
        return check(
          Object.keys(data as DataObject).length <= (value as number),
          `must NOT have more than ${value} properties`
        );
      case 'minProperties':
        return check(
          Object.keys(data as DataObject).length >= (value as number),
          `must NOT have fewer than ${value} properties`
        );
      case 'required': {
        const missing = (value as string[]).find((property) => (data as DataObject)[property] === undefined);

        return check(missing === undefined, `must have required property '${missing}'`);
      }
      case 'propertyNames':
        return Object.keys(data as DataObject).every(
          (key) =>
            validateBranch(context, value as SubSchema, key, path) ||
            failWithBranches(context, path, 'property name must be valid')
        );
      case 'additionalProperties':
        validateAdditionalProperties(schema, data as DataObject, path);

        return true;
      case 'dependencies':
        return validateDependencies(context, value as Record<string, string[] | SubSchema>, data as DataObject, path);
      case 'properties':
        return ownKeys(value).every((property) => {
          const propertyData = (data as DataObject)[property];

          return (
            propertyData === undefined ||
            validate(context, (value as Record<string, SubSchema>)[property], propertyData, childPath(path, property))
          );
        });
      case 'patternProperties':
        return ownKeys(value).every((pattern) =>
          Object.keys(data as DataObject).every(
            (key) =>
              !matchesPattern(pattern, key) ||
              validate(
                context,
                (value as Record<string, SubSchema>)[pattern],
                (data as DataObject)[key],
                childPath(path, key)
              )
          )
        );
      default:
        return true;
    }
  };

  const validateTypeGroups = (
    context: Context,
    schema: SchemaObject,
    types: string[],
    data: unknown,
    path: string
  ): boolean => {
    for (const [type, { applies, keywords }] of Object.entries(TYPE_GROUPS)) {
      if (!hasAnyKeyword(schema, keywords)) continue;

      if (applies(data)) {
        if (!context.composite) assignDefaults(schema, data);
        if (!validateKeywords(context, schema, keywords, data, path)) return false;
      } else if (types.length === 1 && types[0] === type) {
        return fail(context, path, `must be ${schema.type}`);
      }
    }

    return true;
  };

  const validateKeywords = (
    context: Context,
    schema: SchemaObject,
    keywords: string[],
    data: unknown,
    path: string
  ): boolean =>
    keywords.every((keyword) => schema[keyword] === undefined || validateKeyword(context, schema, keyword, data, path));

  const validate = (context: Context, schema: SubSchema, data: unknown, path: string): boolean => {
    if (schema === true) return true;
    if (schema === false) return fail(context, path, 'boolean schema is false');

    const types = getTypes(schema);
    /*
     * Ajv checks the type first, except for a single type that has keywords of its own. It then checks the type
     * together with those keywords, so an error in `enum` or `anyOf` is reported before the type error.
     */
    const checksTypeInGroup = types.length === 1 && hasAnyKeyword(schema, TYPE_GROUPS[types[0]]?.keywords ?? []);
    if (types.length > 0 && !checksTypeInGroup && !types.some((type) => TYPE_CHECKS[type](data))) {
      fail(context, path, `must be ${schema.type}`);
      // Within a branch, Ajv also reports the keywords that apply to any type.
      if (context.composite) validateKeywords(context, schema, ANY_TYPE_KEYWORDS, data, path);

      return false;
    }

    return (
      validateKeywords(context, schema, ANY_TYPE_KEYWORDS, data, path) &&
      validateTypeGroups(context, schema, types, data, path)
    );
  };

  const validateFn: SchemaValidateFunction = (data): data is unknown => {
    const context: Context = { errors: [], composite: false };
    const valid = isObject(rootSchema) && validate(context, rootSchema, data, '');
    validateFn.errors = valid ? null : context.errors;

    return valid;
  };

  return validateFn;
};
