import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Client } from '../client';
import { PostActionEnum } from '../constants';
import { workflow } from '../resources/workflow';
import { actionStepSchemas, channelStepSchemas, providerSchemas } from '../schemas';
import type { JsonSchema } from '../types/schema.types';
import { validateData } from './base.validator';
import { createSchemaInterpreter, type SchemaValidateFunction } from './json-schema.interpreter';

const toError = ({ instancePath, message }: { instancePath: string; message?: string }) => ({ instancePath, message });

const run = (validateFn: SchemaValidateFunction, data: unknown) => {
  const result = structuredClone(data);
  const valid = validateFn(result);

  return { valid, data: result, errors: validateFn.errors?.map(toError) ?? null };
};

const expectSameAsAjv = (schema: object, values: unknown[]) => {
  const ajv = new Ajv({ useDefaults: true, removeAdditional: 'failing', strict: false, logger: false });
  addFormats(ajv);
  const ajvValidateFn = ajv.compile(schema);
  const interpreter = createSchemaInterpreter(schema);

  for (const data of values) {
    expect(run(interpreter, data), JSON.stringify({ schema, data })).toEqual(run(ajvValidateFn, data));
  }
};

const objectWith = (value: unknown) => ({ type: 'object', properties: { value } });

/** Values of every type, checked against the `value` property of each schema below. */
const VALUES: unknown[] = [
  undefined,
  null,
  true,
  false,
  0,
  1,
  -1,
  2.5,
  3,
  10,
  2 ** 31,
  '',
  'a',
  'abc',
  'a/b~c',
  '👋🏽👋🏽',
  '2024-01-15',
  '2024-02-30',
  '2024-01-15T10:00:00Z',
  'a@b.co',
  'https://novu.co/path?x=1',
  '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
  [],
  [1],
  [1, 2, 1],
  ['a', 'b', 'a', 'b'],
  [1, '1', 1],
  [{ a: 1 }, { a: 2 }, { a: 1 }],
  ['a', 1, true],
  [1, 'a', null],
  {},
  { a: 1 },
  { a: 'x', b: 2 },
  { a: 'x', extra: true },
  { b: 2, 'c/d~e': 'x' },
  { kind: 'one', a: 'x', extra: 1 },
  { kind: 'two', a: 'x' },
  { a: { a: { a: 1 } } },
];

const SCHEMAS: Record<string, unknown> = {
  'boolean true': true,
  'boolean false': false,
  empty: {},
  string: { type: 'string' },
  integer: { type: 'integer' },
  'integer with limits': { type: 'integer', minimum: 1, maximum: 3 },
  nullable: { type: 'string', nullable: true, minLength: 1 },
  'several types': { type: ['string', 'null'] },
  'object or array': { type: ['object', 'array'], minItems: 1, minProperties: 1 },
  'keywords without a type': { minLength: 2, minimum: 2, minItems: 2, required: ['a'] },
  'exclusive limits': { type: 'number', exclusiveMinimum: 1, exclusiveMaximum: 10 },
  'multiple of': { type: 'number', multipleOf: 2.5 },
  length: { type: 'string', minLength: 2, maxLength: 3 },
  pattern: { type: 'string', pattern: '^\\p{L}+$' },
  const: { const: { a: 1 } },
  'enum before type': { type: 'string', enum: ['a', 'b'], minLength: 1 },
  'enum without keywords of the type': { type: 'string', enum: ['a', 'b'] },
  'enum of any type': { enum: [1, null, { a: 1 }, [1]] },
  tuple: { type: 'array', items: [{ type: 'string' }, { type: 'number', default: 5 }], additionalItems: false },
  'tuple with more items': { type: 'array', items: [{ type: 'number' }], additionalItems: { type: 'string' } },
  'items and limits': { type: 'array', items: { type: ['string', 'number'] }, minItems: 1, maxItems: 3 },
  'unique items': { type: 'array', uniqueItems: true },
  'unique primitives': { type: 'array', items: { type: 'string' }, uniqueItems: true },
  'unique mixed primitives': { type: 'array', items: { type: ['string', 'number'] }, uniqueItems: true },
  contains: { type: 'array', contains: { type: 'number', minimum: 2 } },
  'contains anything': { type: 'array', contains: true },
  'forbidden properties': { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false },
  'typed additional properties': {
    type: 'object',
    properties: { a: {} },
    additionalProperties: { type: 'object', required: ['z'] },
  },
  'pattern properties': {
    type: 'object',
    patternProperties: { '^[ab]$': { type: 'string' } },
    additionalProperties: false,
  },
  'property limits': { type: 'object', minProperties: 1, maxProperties: 1 },
  'property names': { type: 'object', propertyNames: { maxLength: 1, pattern: '^[a-z]' } },
  'property dependencies': { type: 'object', dependencies: { a: ['b', 'c'], b: ['a'] } },
  'schema dependencies': { type: 'object', dependencies: { a: { required: ['b'] } } },
  required: { type: 'object', required: ['a', 'b'] },
  not: { not: { type: 'string' } },
  'not anything': { not: { title: 'x' } },
  'all of': { allOf: [{ type: 'object', properties: { b: { default: 7 } } }, { required: ['a', 'b'] }] },
  'any of': { anyOf: [{ type: 'string', minLength: 2 }, { type: 'number' }, { type: 'array', items: { minimum: 5 } }] },
  'one of': { oneOf: [{ type: 'number', minimum: 1 }, { type: 'number', maximum: 2 }, { type: 'string' }] },
  'union of closed objects': {
    anyOf: [
      {
        type: 'object',
        properties: { kind: { const: 'one' }, a: { type: 'string' } },
        required: ['kind', 'a'],
        additionalProperties: false,
      },
      { type: 'object', properties: { kind: { const: 'two' }, b: { default: 1 } }, required: ['kind', 'b'] },
    ],
  },
  'if then else': {
    if: { type: 'string' },
    // biome-ignore lint/suspicious/noThenProperty: JSON schema keyword
    then: { minLength: 3 },
    else: { type: 'object', properties: { b: { default: 1 } } },
  },
  'nested if': {
    // biome-ignore lint/suspicious/noThenProperty: JSON schema keyword
    anyOf: [{ if: { type: 'string' }, then: { minLength: 3 } }],
  },
  defaults: {
    type: 'object',
    properties: { a: { type: 'string', default: 'x' }, n: { type: 'object', default: { deep: [1] } } },
    required: ['a', 'n'],
  },
  'default of the property': { type: 'string', default: 'fallback' },
  'format limits': {
    type: 'string',
    format: 'date',
    formatMinimum: '2024-01-15',
    formatExclusiveMaximum: '2024-02-01',
  },
  ...Object.fromEntries(
    ['date', 'date-time', 'time', 'duration', 'email', 'uri', 'uuid', 'regex', 'byte', 'password', 'unknown'].map(
      (format) => [`format ${format}`, { type: 'string', format }]
    )
  ),
  'format int32': { type: 'number', format: 'int32' },
};

describe('createSchemaInterpreter', () => {
  it.each(Object.entries(SCHEMAS))('should give the same result as Ajv for: %s', (_, schema) => {
    const values = VALUES.map((value) => (value === undefined ? {} : { value }));

    expectSameAsAjv(objectWith(schema), values);
    expectSameAsAjv({ anyOf: [objectWith(schema), { required: ['other'] }] }, values);
  });

  it('should give the same result as Ajv for data that is not an object', () => {
    expectSameAsAjv({ type: 'object', properties: { a: { default: 1 } }, additionalProperties: false }, VALUES);
  });

  it('should give the same result as Ajv for refs', () => {
    const schema = {
      type: 'object',
      properties: {
        value: { $ref: '#/definitions/tree' },
        byAnchor: { $ref: '#name' },
        escaped: { $ref: '#/definitions/a~1b%25' },
        chained: { $ref: '#/definitions/chain' },
      },
      definitions: {
        tree: {
          type: 'object',
          properties: { a: { anyOf: [{ $ref: '#/definitions/tree' }, { type: 'string' }] }, b: { default: 1 } },
        },
        name: { $anchor: 'name', type: 'string', minLength: 2 },
        'a/b%': { type: 'number' },
        chain: { $ref: '#/definitions/name' },
      },
    };

    for (const key of ['value', 'byAnchor', 'escaped', 'chained']) {
      expectSameAsAjv(
        schema,
        VALUES.map((value) => ({ [key]: value }))
      );
    }
  });

  it('should give the same result as Ajv when a schema dependency adds a default that activates a later one', () => {
    expectSameAsAjv(
      { type: 'object', dependencies: { a: { properties: { b: { default: 1 } } }, b: { required: ['c'] } } },
      [{ a: 1 }, { a: 1, c: 1 }, { b: 1 }]
    );
  });

  it('should resolve `#/` to the root schema like Ajv, even with a member that has an empty name', () => {
    expectSameAsAjv({ type: 'object', '': { type: 'string' }, properties: { value: { $ref: '#/' } } }, [
      { value: 'hello' },
      { value: {} },
    ]);
  });

  it('should throw for a ref it cannot resolve', () => {
    const validateFn = createSchemaInterpreter(objectWith({ $ref: '#/definitions/missing' }));

    expect(() => validateFn({ value: 1 })).toThrow("can't resolve reference #/definitions/missing");
  });

  const builtInSchemas: [string, Record<string, JsonSchema>][] = [
    ...Object.entries(channelStepSchemas),
    ...Object.entries(actionStepSchemas),
    ...Object.values(providerSchemas).flatMap((providers) => Object.entries(providers)),
  ];

  it.each(builtInSchemas)('should give the same result as Ajv for the built-in schemas of: %s', (_, schemas) => {
    for (const schema of Object.values(schemas)) {
      const properties = Object.keys(schema.properties ?? {});

      expectSameAsAjv(schema, [
        {},
        { subject: 'Hi', body: 'Hello', unknown: 1 },
        { amount: 1, unit: 'days', cron: '* * * * *', type: 'regular' },
        ...properties.flatMap((property) =>
          VALUES.map((value) => ({ subject: 'Hi', body: 'Hello', [property]: value }))
        ),
      ]);
    }
  });
});

describe('runtimes that block code generation from strings', () => {
  /** Cloudflare Workers throw this error for `new Function` while they handle a request. */
  const blockCodeGeneration = () => {
    vi.stubGlobal('Function', function BlockedFunction() {
      throw new EvalError('Code generation from strings disallowed for this context');
    });
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should validate JSON schemas', async () => {
    blockCodeGeneration();
    const schema = {
      type: 'object',
      properties: { name: { type: 'string' }, blocked: { type: 'number', default: 2 } },
      additionalProperties: false,
    } as const;

    expect(await validateData(schema, { name: 'Ann', extra: 1 })).toEqual({
      success: true,
      data: { name: 'Ann', blocked: 2 },
    });
    expect(await validateData(schema, { name: 1 })).toEqual({
      success: false,
      errors: [{ path: '/name', message: 'must be string' }],
    });
  });

  it.each([
    ['without a payload schema', undefined, { subject: 'Hi' }],
    ['with a Zod payload schema', z.object({ name: z.string().default('Ann') }), { subject: 'Hi Ann' }],
  ])('should execute a step of a workflow %s', async (_, payloadSchema, outputs) => {
    blockCodeGeneration();
    const client = new Client({ secretKey: 'some-secret-key' });
    const testWorkflow = workflow(
      'blocked-code-generation',
      async ({ step, payload }) => {
        await step.email('send', async () => ({
          subject: ['Hi', (payload as { name?: string }).name].filter(Boolean).join(' '),
          body: 'Hello',
        }));
      },
      { payloadSchema }
    );
    await client.addWorkflows([testWorkflow]);

    const result = await client.executeWorkflow({
      action: PostActionEnum.EXECUTE,
      workflowId: 'blocked-code-generation',
      stepId: 'send',
      subscriber: {},
      state: [],
      payload: {},
      controls: {},
      context: {},
      env: { name: 'Development', type: 'dev' },
    });

    expect(result.outputs).toEqual({ ...outputs, body: 'Hello' });
  });
});
