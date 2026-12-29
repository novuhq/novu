import { findSensitiveFieldInPath, type SensitiveFieldMatcher } from '@novu/shared';

/**
 * Whether a value is a step condition of an older workflow, stored as `{ field: 'otp', actual: '123456' }`
 * (`FilterProcessingDetails`), whose `field` is sensitive: its `actual` then holds that field's value. Filter asks when
 * a step log is written and Hide when it's read.
 */
export function isSensitiveCondition(value: object, matcher: SensitiveFieldMatcher): boolean {
  return (
    'actual' in value &&
    'field' in value &&
    typeof value.field === 'string' &&
    findSensitiveFieldInPath(value.field.split('.'), matcher) !== undefined
  );
}
