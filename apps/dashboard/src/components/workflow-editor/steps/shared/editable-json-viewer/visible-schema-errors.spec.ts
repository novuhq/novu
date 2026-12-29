import { HIDDEN_VALUE } from '@novu/shared';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { visibleSchemaErrors } from './visible-schema-errors';

const validate = new Ajv({ allErrors: true }).compile({
  type: 'object',
  properties: {
    firstName: { type: 'string' },
    age: { type: 'number' },
    data: { type: 'object', properties: { 'a/b': { type: 'number' } } },
  },
});

function errorsFor(data: unknown) {
  validate(data);

  return visibleSchemaErrors(validate.errors, data).map((error) => error.instancePath);
}

describe('visibleSchemaErrors', () => {
  it('sets aside a hidden value that stands in for an object, as a hidden subscriber custom data does', () => {
    expect(errorsFor({ firstName: HIDDEN_VALUE, data: HIDDEN_VALUE })).toEqual([]);
  });

  it('keeps the errors of values the member can see', () => {
    expect(errorsFor({ age: 'old', data: HIDDEN_VALUE })).toEqual(['/age']);
  });

  it('resolves escaped pointer tokens', () => {
    expect(errorsFor({ data: { 'a/b': HIDDEN_VALUE } })).toEqual([]);
    expect(errorsFor({ data: { 'a/b': 'x' } })).toEqual(['/data/a~1b']);
  });

  it('returns nothing when there are no errors', () => {
    expect(visibleSchemaErrors(null, {})).toEqual([]);
  });
});
