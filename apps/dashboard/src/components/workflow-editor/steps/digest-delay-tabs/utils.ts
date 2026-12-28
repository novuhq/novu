import {
  CronDayOfMonth,
  CronDayOfWeek,
  CronExpressionParser,
  CronField,
  CronFieldCollection,
  CronHour,
  CronMinute,
  CronMonth,
  CronSecond,
  DayOfMonthRange,
  DayOfWeekRange,
  HourRange,
  MonthRange,
  SixtyRange,
} from 'cron-parser';
import isEqual from 'lodash.isequal';

import { dedup, range, sort } from '@/utils/arrays';

export enum PeriodValues {
  MINUTE = 'minute',
  HOUR = 'hour',
  DAY = 'day',
  WEEK = 'week',
  MONTH = 'month',
  YEAR = 'year',
}

export interface Unit {
  type: PeriodValues;
  min: number;
  max: number;
  total: number;
  alt?: string[];
}

export type UiCronFields = {
  second: number[];
  minute: number[];
  hour: number[];
  dayOfWeek: number[];
  dayOfMonth: number[];
  month: number[];
};

const EVERY_SECOND = range(0, 59);
const EVERY_MINUTE = range(0, 59);
const EVERY_HOUR = range(0, 23);
const EVERY_DAY_OF_MONTH = range(1, 31);
const EVERY_MONTH = range(1, 12);
const EVERY_DAY_OF_WEEK = range(0, 7);

export const EVERY_MINUTE_CRON = '* * * * *';

const MINUTE_UNIT: Unit = {
  type: PeriodValues.MINUTE,
  min: 0,
  max: 59,
  total: 60,
};

const HOUR_UNIT: Unit = {
  type: PeriodValues.HOUR,
  min: 0,
  max: 23,
  total: 24,
};

const DAY_UNIT: Unit = {
  type: PeriodValues.DAY,
  min: 1,
  max: 31,
  total: 31,
};

const MONTH_UNIT: Unit = {
  type: PeriodValues.MONTH,
  min: 1,
  max: 12,
  total: 12,
};

const WEEK_UNIT: Unit = {
  type: PeriodValues.WEEK,
  min: 0,
  max: 6,
  total: 7,
};

const UNITS: Unit[] = [MINUTE_UNIT, HOUR_UNIT, DAY_UNIT, MONTH_UNIT, WEEK_UNIT];

function isEveryMinute(minute: number[]) {
  return minute.length === 0 || minute.length === MINUTE_UNIT.total;
}

function isEveryHour(hour: number[]) {
  return hour.length === 0 || hour.length === HOUR_UNIT.total;
}

function isEveryDayOfWeek(dayOfWeek: number[]) {
  return dayOfWeek.length === 0 || dayOfWeek.length >= WEEK_UNIT.total;
}

function isEveryDayOfMonth(dayOfMonth: number[]) {
  return dayOfMonth.length === 0 || dayOfMonth.length === DAY_UNIT.total;
}

function isEveryMonth(month: number[]) {
  return month.length === 0 || month.length === MONTH_UNIT.total;
}

/**
 * Convert a string to number but fail if not valid for cron
 */
function convertStringToNumber(str: string) {
  const parseIntValue = parseInt(str, 10);
  const numberValue = Number(str);

  return parseIntValue === numberValue ? numberValue : NaN;
}

/**
 * Replaces the alternative representations of numbers in a string
 */
function replaceAlternatives(str: string, min: number, alt?: string[]) {
  if (alt) {
    str = str.toUpperCase();

    for (let i = 0; i < alt.length; i++) {
      str = str.replace(alt[i], `${i + min}`);
    }
  }

  return str;
}

/**
 * Replace all 7 with 0 as Sunday can be represented by both
 */
function fixSunday(values: number[], unit: Unit) {
  if (unit.type === PeriodValues.WEEK) {
    values = values.map((value) => {
      if (value === 7) {
        return 0;
      }

      return value;
    });
  }

  return values;
}

/**
 * Parses a range string
 */
function parseRange(rangeStr: string, context: string, unit: Unit) {
  const subparts = rangeStr.split('-');

  if (subparts.length === 1) {
    const value = convertStringToNumber(subparts[0]);

    if (isNaN(value)) {
      throw new Error(`Invalid value "${context}" for ${unit.type}`);
    }

    return [value];
  } else if (subparts.length === 2) {
    const minValue = convertStringToNumber(subparts[0]);
    const maxValue = convertStringToNumber(subparts[1]);

    if (isNaN(minValue) || isNaN(maxValue)) {
      throw new Error(`Invalid value "${context}" for ${unit.type}`);
    }

    // Fix to allow equal min and max range values
    // cf: https://github.com/roccivic/cron-converter/pull/15
    if (maxValue < minValue) {
      throw new Error(`Max range is less than min range in "${rangeStr}" for ${unit.type}`);
    }

    return range(minValue, maxValue);
  } else {
    throw new Error(`Invalid value "${rangeStr}" for ${unit.type}`);
  }
}

/**
 * Finds an element from values that is outside of the range of unit
 */
function outOfRange(values: number[], unit: Unit) {
  const first = values[0];
  const last = values[values.length - 1];

  if (first < unit.min) {
    return first;
  } else if (last > unit.max) {
    return last;
  }

  return;
}

/**
 * Parses the step from a part string
 */
function parseStep(step: string, unit: Unit) {
  if (typeof step !== 'undefined') {
    const parsedStep = convertStringToNumber(step);

    if (isNaN(parsedStep) || parsedStep < 1) {
      throw new Error(`Invalid interval step value "${step}" for ${unit.type}`);
    }

    return parsedStep;
  }
}

/**
 * Applies an interval step to a collection of values
 */
function applyInterval(values: number[], step?: number) {
  if (step) {
    const minVal = values[0];

    values = values.filter((value) => {
      return value % step === minVal % step || value === minVal;
    });
  }

  return values;
}

/**
 * Parses a string as a range of positive integers
 */
function parsePartString(str: string, unit: Unit) {
  if (str === '*' || str === '*/1') {
    return [];
  }

  const values = sort(
    dedup(
      fixSunday(
        replaceAlternatives(str, unit.min, unit.alt)
          .split(',')
          .flatMap((value) => {
            const valueParts = value.split('/');

            if (valueParts.length > 2) {
              throw new Error(`Invalid value "${str} for "${unit.type}"`);
            }

            let parsedValues: number[];
            const left = valueParts[0];
            const right = valueParts[1];

            if (left === '*') {
              parsedValues = range(unit.min, unit.max);
            } else if (right !== undefined && !left.includes('-')) {
              // `5/15` starts at 5 and repeats until the end of the range. Weekdays end at 7, which is also Sunday.
              const max = unit.type === PeriodValues.WEEK ? 7 : unit.max;
              parsedValues = parseRange(`${left}-${max}`, str, unit);
            } else {
              parsedValues = parseRange(left, str, unit);
            }

            const step = parseStep(right, unit);
            const intervalValues = applyInterval(parsedValues, step);

            return intervalValues;
          }),
        unit
      )
    )
  );

  const value = outOfRange(values, unit);

  if (typeof value !== 'undefined') {
    throw new Error(`Value "${value}" out of range for ${unit.type}`);
  }

  // Prevent to return full array
  // If all values are selected we don't want any selection visible
  if (values.length === unit.total) {
    return [];
  }

  return values;
}

/**
 * Parses a cron string to an array of parts
 */
export function parseCronString(str: string) {
  if (typeof str !== 'string') {
    throw new Error('Invalid cron string');
  }

  const parts = str.replace(/\s+/g, ' ').trim().split(' ');

  if (parts.length === 5) {
    return parts.map((partStr, idx) => {
      return parsePartString(partStr, UNITS[idx]);
    });
  }

  throw new Error('Invalid cron string format');
}

export function getPeriodFromCronParts(cronParts: number[][]): PeriodValues {
  if (cronParts[3].length > 0) {
    return PeriodValues.YEAR;
  } else if (cronParts[2].length > 0) {
    return PeriodValues.MONTH;
  } else if (cronParts[4].length > 0) {
    return PeriodValues.WEEK;
  } else if (cronParts[1].length > 0) {
    return PeriodValues.DAY;
  } else if (cronParts[0].length > 0) {
    return PeriodValues.HOUR;
  }

  return PeriodValues.MINUTE;
}

/**
 * Parses a cron string to the fields shown in the UI.
 * cron-parser rejects lists that repeat a value, such as `0,7` or `0,*\/15`, so those are deduplicated first.
 */
export function parseCronToUiFields(str: string): UiCronFields {
  try {
    return toUiFields(CronExpressionParser.parse(str).fields);
  } catch (error) {
    if (typeof str !== 'string' || !str.includes(',')) {
      throw error;
    }

    const deduplicated = parseCronString(str)
      .map((values) => (values.length === 0 ? '*' : values.join(',')))
      .join(' ');

    return toUiFields(CronExpressionParser.parse(deduplicated).fields);
  }
}

function toUiFields(fields: CronFieldCollection): UiCronFields {
  // A wildcard day of month only holds the days its months have, so its values alone don't identify it.
  const toUiValues = (field: CronField, every: number[]) =>
    field.isWildcard || isEqual(field.values, every) ? [] : (field.values as number[]);

  return {
    second: toUiValues(fields.second, EVERY_SECOND),
    minute: toUiValues(fields.minute, EVERY_MINUTE),
    hour: toUiValues(fields.hour, EVERY_HOUR),
    dayOfWeek: toUiValues(fields.dayOfWeek, EVERY_DAY_OF_WEEK),
    dayOfMonth: toUiValues(fields.dayOfMonth, EVERY_DAY_OF_MONTH),
    month: toUiValues(fields.month, EVERY_MONTH),
  };
}

export function toCronFields(fields: UiCronFields): CronFieldCollection {
  const orEvery = (values: number[], every: number[]) => (values.length === 0 ? every : values);

  return new CronFieldCollection({
    second: new CronSecond(orEvery(fields.second, EVERY_SECOND) as SixtyRange[]),
    minute: new CronMinute(orEvery(fields.minute, EVERY_MINUTE) as SixtyRange[]),
    hour: new CronHour(orEvery(fields.hour, EVERY_HOUR) as HourRange[]),
    dayOfWeek: new CronDayOfWeek(
      (isEveryDayOfWeek(fields.dayOfWeek) ? EVERY_DAY_OF_WEEK : fields.dayOfWeek) as DayOfWeekRange[]
    ),
    dayOfMonth: new CronDayOfMonth(orEvery(fields.dayOfMonth, EVERY_DAY_OF_MONTH) as DayOfMonthRange[]),
    month: new CronMonth(orEvery(fields.month, EVERY_MONTH) as MonthRange[]),
  });
}

const PERIODS_BY_LENGTH = [
  PeriodValues.MINUTE,
  PeriodValues.HOUR,
  PeriodValues.DAY,
  PeriodValues.WEEK,
  PeriodValues.MONTH,
  PeriodValues.YEAR,
];

/**
 * Builds the cron for a period. A field is only restricted when the period is long enough to show it,
 * otherwise it allows every value. A restricted field that has no selection gets a default value.
 */
export function getCronBasedOnPeriod(
  period: PeriodValues,
  { minute, hour, dayOfWeek, dayOfMonth, month }: UiCronFields
) {
  const isAtLeast = (shortest: PeriodValues) =>
    PERIODS_BY_LENGTH.indexOf(period) >= PERIODS_BY_LENGTH.indexOf(shortest);
  const restrictFrom = (shortest: PeriodValues, values: number[], isEvery: boolean, defaultValue: number) => {
    if (!isAtLeast(shortest)) {
      return [];
    }

    return isEvery ? [defaultValue] : values;
  };

  return toCronFields({
    second: [],
    minute: restrictFrom(PeriodValues.HOUR, minute, isEveryMinute(minute), 0),
    hour: restrictFrom(PeriodValues.DAY, hour, isEveryHour(hour), 12),
    dayOfWeek: restrictFrom(PeriodValues.WEEK, dayOfWeek, isEveryDayOfWeek(dayOfWeek), 1),
    dayOfMonth: restrictFrom(PeriodValues.MONTH, dayOfMonth, isEveryDayOfMonth(dayOfMonth), 1),
    month: restrictFrom(PeriodValues.YEAR, month, isEveryMonth(month), 1),
  }).stringify();
}
