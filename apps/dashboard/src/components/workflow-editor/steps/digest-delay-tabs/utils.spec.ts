import { describe, expect, it } from 'vitest';
import { getCronBasedOnPeriod, PeriodValues, parseCronString, parseCronToUiFields, toCronFields } from './utils';

describe('cron fields', () => {
  it('should show a field that allows every value as empty', () => {
    expect(parseCronToUiFields('* * * * *')).toEqual({
      second: [0],
      minute: [],
      hour: [],
      dayOfWeek: [],
      dayOfMonth: [],
      month: [],
    });
  });

  it('should show every day of a month with 30 days as empty', () => {
    expect(parseCronToUiFields('0 9 * 4 *').dayOfMonth).toEqual([]);
  });

  it.each([
    ['0 9 * * 0,7', { dayOfWeek: [0], hour: [9] }],
    ['0,*/15 * * * *', { minute: [0, 15, 30, 45] }],
    ['5/15,20 * * * *', { minute: [5, 20, 35, 50] }],
  ])('should parse a list that repeats a value: %s', (cron, expected) => {
    expect(parseCronToUiFields(cron)).toMatchObject(expected);
  });

  it.each([
    ['0 9 * * 7/1', [0]],
    ['0 9 * * 1/2', [0, 1, 3, 5]],
  ])('should include Sunday in a weekday step that reaches 7: %s', (cron, expected) => {
    expect(parseCronString(cron)[4]).toEqual(expected);
  });

  it('should reject an out of range value', () => {
    expect(() => parseCronToUiFields('61,61 * * * *')).toThrow();
  });

  it.each(['* * * * *', '0 9 * * 1-5', '30 12 1,15 * *', '0 0 1 1 0', '*/15 * * * *'])(
    'should round trip %s',
    (cron) => {
      expect(toCronFields(parseCronToUiFields(cron)).stringify()).toBe(cron);
    }
  );

  it('should use a wildcard when every day of the week is selected', () => {
    const fields = { ...parseCronToUiFields('0 12 1 * 1'), dayOfWeek: [0, 1, 2, 3, 4, 5, 6] };

    expect(toCronFields(fields).stringify()).toBe('0 12 1 * *');
  });

  it.each([
    [PeriodValues.MINUTE, '* * * * *'],
    [PeriodValues.HOUR, '0 * * * *'],
    [PeriodValues.DAY, '0 12 * * *'],
    [PeriodValues.WEEK, '0 12 * * 1'],
    [PeriodValues.MONTH, '0 12 1 * 1'],
    [PeriodValues.YEAR, '0 12 1 1 1'],
  ])('should build the default cron for period %s', (period, expected) => {
    expect(getCronBasedOnPeriod(period, parseCronToUiFields('* * * * *'))).toBe(expected);
  });
});
