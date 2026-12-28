import {
  createSensitiveFieldMatcher,
  FILTERED_VALUE,
  filterWithSensitiveFields,
  findSensitiveFieldInPath,
} from '@novu/shared';

type DurationValue = { amount: unknown; unit: unknown };

/**
 * The errors of a dynamic delay that quote the value it read, as the text around the value. The step logs keep them, and
 * Hide finds the value to mask by this text (`replaceDynamicDelayValue`), in the logs stored before too: when a text
 * changes, logs with the old one show their value unless the old text stays recognized.
 */
const DYNAMIC_DELAY_ERRORS = {
  invalidFormat: {
    before: "Dynamic delay value '",
    after: "' is not a valid format. Expected ISO-8601 timestamp or duration object { amount: number, unit: string }",
    quote: (value: unknown) => JSON.stringify(value),
  },
  pastDate: {
    before: "Dynamic delay timestamp '",
    after: "' must be a future date",
    quote: (value: unknown) => String(value),
  },
  invalidAmount: {
    before: "Invalid amount '",
    after: "' in dynamic delay",
    quote: (value: unknown) => String((value as DurationValue).amount),
  },
  invalidUnit: {
    before: "Invalid time unit '",
    after: "' in dynamic delay",
    quote: (value: unknown) => String((value as DurationValue).unit),
  },
};

export type DynamicDelayError = keyof typeof DYNAMIC_DELAY_ERRORS;

const KEY_NOT_FOUND = { before: "Dynamic delay key '", after: "' not found in payload" };

/**
 * The error's text for the value read at `dynamicKey`, such as `payload.tokenExpiry`. With the run's sensitive fields,
 * it holds `[filtered]` instead of the value when the key or one of its parents matches, and instead of the matching
 * values inside it otherwise.
 */
export function describeDynamicDelayError(
  error: DynamicDelayError,
  { value, dynamicKey, sensitiveFields }: { value: unknown; dynamicKey: string; sensitiveFields?: readonly string[] }
): string {
  const { before, after, quote } = DYNAMIC_DELAY_ERRORS[error];
  const quoted = isSensitiveKey(dynamicKey, sensitiveFields)
    ? FILTERED_VALUE
    : quote(filterWithSensitiveFields(value, sensitiveFields));

  return `${before}${quoted}${after}`;
}

/**
 * The error's text for a key that reads nothing. A key written as `{{payload.tokenExpiry}}` arrives here as the value
 * of that field, so only a path in the payload is quoted.
 */
export function describeDynamicDelayKeyNotFound(dynamicKey: string): string {
  return isPayloadPath(dynamicKey)
    ? `${KEY_NOT_FOUND.before}${dynamicKey}${KEY_NOT_FOUND.after}`
    : 'Dynamic delay key not found in payload. Expected a path such as payload.sendAt, without curly braces';
}

/** The text with `replacement` as the quoted value, or undefined when it isn't an error that quotes one. */
export function replaceDynamicDelayValue(text: string, replacement: string): string | undefined {
  const error = [...Object.values(DYNAMIC_DELAY_ERRORS), KEY_NOT_FOUND].find(
    ({ before, after }) =>
      text.length >= before.length + after.length && text.startsWith(before) && text.endsWith(after)
  );

  if (!error) {
    return undefined;
  }

  const { before, after } = error;
  const quotesKeyName = error === KEY_NOT_FOUND && isPayloadPath(text.slice(before.length, -after.length));

  return quotesKeyName ? undefined : `${before}${replacement}${after}`;
}

/**
 * Whether a dynamic delay's key is a path in the payload, the only place the delay reads from. Any other key can be a
 * value of the payload: `{{payload.tokenExpiry}}` arrives rendered.
 */
export function isPayloadPath(dynamicKey: string): boolean {
  return dynamicKey === 'payload' || dynamicKey.startsWith('payload.');
}

/** The key's own path starts after `payload`, the root every dynamic key has. */
function isSensitiveKey(dynamicKey: string, sensitiveFields: readonly string[] | undefined): boolean {
  if (!sensitiveFields?.length) {
    return false;
  }

  const [, ...path] = dynamicKey.split('.');

  return findSensitiveFieldInPath(path, createSensitiveFieldMatcher(sensitiveFields)) !== undefined;
}
