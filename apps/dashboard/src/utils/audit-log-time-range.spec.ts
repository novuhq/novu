import { describe, expect, it } from 'vitest';
import {
  customRangeOf,
  occurredRangeOf,
  pickDay,
  readTimeRange,
  timeRangeDraftOf,
  timeRangeLabelOf,
  timeRangePhraseOf,
} from './audit-log-time-range';

// Times are built in the zone the tests run in, as the picker takes them in the browser's.
const nov9 = new Date(2026, 10, 9, 13, 47);
const dec9 = new Date(2026, 11, 9, 13, 47);
const custom = { dateRange: 'custom', from: nov9.toISOString(), to: dec9.toISOString() };

describe('audit log time range in the URL', () => {
  it('reads a preset, and the default for anything else', () => {
    expect(readTimeRange('15m', null, null)).toEqual({ dateRange: '15m', from: '', to: '' });
    expect(readTimeRange('12m', 'ignored', 'ignored')).toEqual({ dateRange: '12m', from: '', to: '' });
    expect(readTimeRange('2y', null, null)).toEqual({ dateRange: '30d', from: '', to: '' });
    expect(readTimeRange(null, null, null)).toEqual({ dateRange: '30d', from: '', to: '' });
  });

  it('reads a custom range with a start no later than its end', () => {
    expect(readTimeRange('custom', nov9.toISOString(), dec9.toISOString())).toEqual(custom);
    expect(readTimeRange('custom', nov9.toISOString(), nov9.toISOString())).toEqual({
      ...custom,
      to: nov9.toISOString(),
    });
  });

  it('falls back to the default for a custom range it cannot read', () => {
    const fallback = { dateRange: '30d', from: '', to: '' };

    expect(readTimeRange('custom', dec9.toISOString(), nov9.toISOString())).toEqual(fallback);
    expect(readTimeRange('custom', 'yesterday', dec9.toISOString())).toEqual(fallback);
    expect(readTimeRange('custom', nov9.toISOString(), null)).toEqual(fallback);
  });
});

describe('audit log time range asked for', () => {
  it('runs a preset from its length before now, with no end', () => {
    const now = Date.UTC(2026, 11, 9, 12, 0);

    expect(occurredRangeOf({ dateRange: '15m', from: '', to: '' }, now)).toEqual({
      occurredGte: '2026-12-09T11:45:00.000Z',
    });
    expect(occurredRangeOf({ dateRange: '3d', from: '', to: '' }, now)).toEqual({
      occurredGte: '2026-12-06T12:00:00.000Z',
    });
  });

  it('keeps a custom range as picked', () => {
    expect(occurredRangeOf(custom)).toEqual({ occurredGte: custom.from, occurredLte: custom.to });
  });
});

describe('audit log time range names', () => {
  it("names a preset, and a custom range's start and end", () => {
    expect(timeRangeLabelOf({ dateRange: '1h', from: '', to: '' })).toBe('Last 1 hour');
    expect(timeRangeLabelOf(custom)).toBe('Nov 09, 13:47 → Dec 09, 13:47');
  });

  it('puts the range in a sentence', () => {
    expect(timeRangePhraseOf({ dateRange: '30d', from: '', to: '' })).toBe('in the last 30 days');
    expect(timeRangePhraseOf(custom)).toBe('between Nov 09, 13:47 and Dec 09, 13:47');
  });
});

describe('audit log time range picker', () => {
  it('opens on the applied range, a preset ending now', () => {
    expect(timeRangeDraftOf({ dateRange: '30d', from: '', to: '' }, dec9.getTime())).toEqual({
      fromDate: '2026-11-09',
      fromTime: '13:47',
      toDate: '2026-12-09',
      toTime: '13:47',
    });
    expect(timeRangeDraftOf(custom)).toEqual({
      fromDate: '2026-11-09',
      fromTime: '13:47',
      toDate: '2026-12-09',
      toTime: '13:47',
    });
  });

  it('starts a range of whole days on the first click, and ends it on the second', () => {
    const whole = { fromDate: '2026-11-09', fromTime: '13:47', toDate: '2026-12-09', toTime: '13:47' };
    const started = pickDay(whole, new Date(2026, 11, 2));

    expect(started).toEqual({ fromDate: '2026-12-02', fromTime: '00:00', toDate: '', toTime: '23:59' });
    expect(pickDay(started, new Date(2026, 11, 5))).toEqual({ ...started, toDate: '2026-12-05' });
    expect(pickDay(started, new Date(2026, 11, 2))).toEqual({ ...started, toDate: '2026-12-02' });
  });

  it('takes a second day before the first as the start', () => {
    const started = { fromDate: '2026-12-02', fromTime: '00:00', toDate: '', toTime: '23:59' };

    expect(pickDay(started, new Date(2026, 10, 28))).toEqual({
      ...started,
      fromDate: '2026-11-28',
      toDate: '2026-12-02',
    });
  });

  it('applies From and To with all of the last minute', () => {
    expect(customRangeOf({ fromDate: '2026-11-09', fromTime: '13:47', toDate: '2026-12-09', toTime: '13:47' })).toEqual(
      {
        dateRange: 'custom',
        from: nov9.toISOString(),
        to: new Date(2026, 11, 9, 13, 47, 59, 999).toISOString(),
      }
    );
  });

  it('applies nothing outside the days it can show, such as a year still being typed', () => {
    const bounds = { earliest: new Date(2025, 11, 9), latest: new Date(2026, 11, 9, 23, 59, 59, 999) };
    const draft = { fromDate: '2026-11-15', fromTime: '00:00', toDate: '2026-12-09', toTime: '23:59' };

    expect(customRangeOf(draft, bounds)?.from).toBe(new Date(2026, 10, 15).toISOString());
    expect(customRangeOf({ ...draft, fromDate: '0202-11-15' }, bounds)).toBeUndefined();
    expect(customRangeOf({ ...draft, toDate: '2027-01-01' }, bounds)).toBeUndefined();
  });

  it('applies nothing while a field is empty or the start is after the end', () => {
    expect(customRangeOf({ fromDate: '2026-12-02', fromTime: '00:00', toDate: '', toTime: '23:59' })).toBeUndefined();
    expect(
      customRangeOf({ fromDate: '2026-12-02', fromTime: '', toDate: '2026-12-05', toTime: '23:59' })
    ).toBeUndefined();
    expect(
      customRangeOf({ fromDate: '2026-12-09', fromTime: '13:48', toDate: '2026-12-09', toTime: '13:47' })
    ).toBeUndefined();
  });
});
