import { parseCronExpression } from './parse-cron-expression';

const currentDate = new Date('2026-12-28T10:07:00Z');

function nextDates(expression: string, tz = 'UTC') {
  const cron = parseCronExpression(expression, { currentDate, tz });

  return [cron.next(), cron.next(), cron.next()].map((date) => date.toDate().toISOString());
}

describe('parseCronExpression', () => {
  it.each([
    ['repeated wildcards', `${Array(1_000_000).fill('*').join(',')} * * * *`],
    ['repeated ranges', `${Array(1_000_000).fill('0-59').join(',')} * * * *`],
    ['repeated wildcards under the length limit', `${Array(400).fill('*').join(',')} * * * *`.padEnd(1025)],
  ])('should reject an oversized expression without expanding it: %s', (_, expression) => {
    const startedAt = performance.now();

    expect(() => parseCronExpression(expression)).toThrow(/too long/);
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  it('should stay cheap for the largest list that fits the length limit', () => {
    const expression = `${Array(500).fill('*').join(',')} * * * *`;
    const startedAt = performance.now();

    expect(nextDates(expression)[0]).toBe('2026-12-28T10:08:00.000Z');
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  it.each([
    ['0,*/15 * * * *', ['2026-12-28T10:15:00.000Z', '2026-12-28T10:30:00.000Z', '2026-12-28T10:45:00.000Z']],
    ['0 9 * * 0,7', ['2027-01-03T09:00:00.000Z', '2027-01-10T09:00:00.000Z', '2027-01-17T09:00:00.000Z']],
    ['0 9 * * MON-FRI,WED', ['2026-12-29T09:00:00.000Z', '2026-12-30T09:00:00.000Z', '2026-12-31T09:00:00.000Z']],
    ['0 0 9 1,1-2 * *', ['2027-01-01T09:00:00.000Z', '2027-01-02T09:00:00.000Z', '2027-02-01T09:00:00.000Z']],
  ])('should keep accepting a list that repeats a value: %s', (expression, expected) => {
    expect(nextDates(expression)).toEqual(expected);
  });

  it.each([
    ['0 9 */1 * 1', ['2027-01-04T09:00:00.000Z', '2027-01-11T09:00:00.000Z', '2027-01-18T09:00:00.000Z']],
    ['0 9 1-31 * 1', ['2027-01-04T09:00:00.000Z', '2027-01-11T09:00:00.000Z', '2027-01-18T09:00:00.000Z']],
    ['0 9 1 * 1-7', ['2027-01-01T09:00:00.000Z', '2027-02-01T09:00:00.000Z', '2027-03-01T09:00:00.000Z']],
  ])('should treat a day field that allows every day as a wildcard: %s', (expression, expected) => {
    expect(nextDates(expression)).toEqual(expected);
  });

  it('should apply the timezone to a deduplicated expression', () => {
    expect(nextDates('0 9,9 * * *', 'America/New_York')[0]).toBe('2026-12-28T14:00:00.000Z');
  });

  it.each(['abc', '61 * * * *', '1,,2 * * * *', '1,61 * * * *', '* * * * * * *'])(
    'should reject the invalid expression %s',
    (expression) => {
      expect(() => parseCronExpression(expression)).toThrow();
    }
  );
});
