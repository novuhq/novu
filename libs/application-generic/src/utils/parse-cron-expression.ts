import { type CronExpression, type CronExpressionOptions, CronExpressionParser } from 'cron-parser';

const CRON_FIELDS = ['second', 'minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek'] as const;

type CronFieldName = (typeof CRON_FIELDS)[number];

/** The number of values each day field expands to when it allows every day. Day of week holds Sunday as both 0 and 7. */
const EVERY_DAY_COUNT: Partial<Record<CronFieldName, number>> = { dayOfMonth: 31, dayOfWeek: 8 };

const MAX_EXPRESSION_LENGTH = 1024;

/**
 * Parses a user-supplied cron expression. Always use this instead of calling cron-parser directly.
 *
 * cron-parser >= 5.10.1 limits the size of an expression (CVE-2026-137058), but v5 also reads some expressions
 * differently from v4. Saved workflows use them, so they are rewritten to keep their v4 schedule:
 * - a list that repeats a value, such as `0,30,30` or `0,7` (both Sunday), is an error in v5;
 * - a day field that allows every day without being `*`, such as `1-31`, no longer counts as a wildcard in v5, so
 *   `0 9 1-31 * 1` would run every day instead of every Monday.
 */
export function parseCronExpression(expression: string, options?: CronExpressionOptions): CronExpression {
  return CronExpressionParser.parse(normalizeCronExpression(expression), options);
}

function normalizeCronExpression(expression: string): string {
  // The parser rejects a longer expression, so it must not be expanded here.
  if (typeof expression !== 'string' || expression.length > MAX_EXPRESSION_LENGTH) {
    return expression;
  }

  const parts = expression.trim().split(/\s+/);
  const firstField = CRON_FIELDS.length - parts.length;

  if (firstField < 0) {
    return expression;
  }

  try {
    return parts.map((part, index) => normalizeField(part, CRON_FIELDS[firstField + index])).join(' ');
  } catch {
    // Let the parser report what is wrong with the original expression.
    return expression;
  }
}

function normalizeField(part: string, field: CronFieldName): string {
  if (!/[,/-]/.test(part)) {
    return part;
  }

  const items = part.split(',');
  if (items.includes('')) {
    throw new Error('Invalid list value format');
  }

  const values = new Set([...new Set(items)].flatMap((item) => parseFieldValues(item, field)));

  if (values.size === EVERY_DAY_COUNT[field]) {
    return '*';
  }

  if (items.length === 1) {
    return part;
  }

  if (field === 'dayOfWeek' && values.delete(7)) {
    values.add(0);
  }

  return [...values].join(',');
}

function parseFieldValues(item: string, field: CronFieldName): (number | string)[] {
  const expression = CRON_FIELDS.map((name) => (name === field ? item : '*')).join(' ');

  return CronExpressionParser.parse(expression).fields[field].values;
}
