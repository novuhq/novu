import { endOfMinute, format, isValid, parse } from 'date-fns';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The time ranges one click picks, each ending now. */
export const AUDIT_LOG_DATE_RANGES = [
  { value: '15m', label: 'Last 15 minutes', ms: 15 * MINUTE },
  { value: '1h', label: 'Last 1 hour', ms: HOUR },
  { value: '3h', label: 'Last 3 hours', ms: 3 * HOUR },
  { value: '24h', label: 'Last 24 hours', ms: DAY },
  { value: '3d', label: 'Last 3 days', ms: 3 * DAY },
  { value: '7d', label: 'Last 7 days', ms: 7 * DAY },
  { value: '30d', label: 'Last 30 days', ms: 30 * DAY },
  { value: '90d', label: 'Last 90 days', ms: 90 * DAY },
  { value: '12m', label: 'Last 12 months', ms: 365 * DAY },
] as const;

export const DEFAULT_AUDIT_LOG_DATE_RANGE = '30d';
/** The longest range: everything the log keeps. */
export const LONGEST_AUDIT_LOG_DATE_RANGE = '12m';
/** A range picked by its start and end. */
export const CUSTOM_AUDIT_LOG_DATE_RANGE = 'custom';

/** A preset's value with `from` and `to` empty, or `custom` with its start and end as ISO times. */
export type AuditLogTimeRange = { dateRange: string; from: string; to: string };

/** What the picker's From and To fields hold, in the browser's time zone: dates as `yyyy-MM-dd`, times as `HH:mm`. */
export type TimeRangeDraft = { fromDate: string; fromTime: string; toDate: string; toTime: string };

const DATE_FORMAT = 'yyyy-MM-dd';
const TIME_FORMAT = 'HH:mm';
const LABEL_FORMAT = 'MMM dd, HH:mm';

function presetOf(dateRange: string) {
  return (
    AUDIT_LOG_DATE_RANGES.find((option) => option.value === dateRange) ??
    AUDIT_LOG_DATE_RANGES.find((option) => option.value === DEFAULT_AUDIT_LOG_DATE_RANGE) ??
    AUDIT_LOG_DATE_RANGES[0]
  );
}

/** The URL's time range. A custom one needs two readable times, the start not after the end; else it is the default. */
export function readTimeRange(dateRange: string | null, from: string | null, to: string | null): AuditLogTimeRange {
  if (dateRange === CUSTOM_AUDIT_LOG_DATE_RANGE && from && to) {
    const start = new Date(from);
    const end = new Date(to);

    if (isValid(start) && isValid(end) && start <= end) {
      return { dateRange, from: start.toISOString(), to: end.toISOString() };
    }
  }

  const isPreset = AUDIT_LOG_DATE_RANGES.some((option) => option.value === dateRange);

  return { dateRange: isPreset && dateRange ? dateRange : DEFAULT_AUDIT_LOG_DATE_RANGE, from: '', to: '' };
}

/** What the API is asked for: a preset runs from its length before `now`, and a custom range is fixed. */
export function occurredRangeOf(
  range: AuditLogTimeRange,
  now = Date.now()
): { occurredGte: string; occurredLte?: string } {
  if (range.dateRange === CUSTOM_AUDIT_LOG_DATE_RANGE) {
    return { occurredGte: range.from, occurredLte: range.to };
  }

  return { occurredGte: new Date(now - presetOf(range.dateRange).ms).toISOString() };
}

/** The filter's text: the preset's name, or a custom range's start and end in the browser's time zone. */
export function timeRangeLabelOf(range: AuditLogTimeRange): string {
  if (range.dateRange === CUSTOM_AUDIT_LOG_DATE_RANGE) {
    return `${format(new Date(range.from), LABEL_FORMAT)} → ${format(new Date(range.to), LABEL_FORMAT)}`;
  }

  return presetOf(range.dateRange).label;
}

/** The range in a sentence, as in "No events in the last 30 days". */
export function timeRangePhraseOf(range: AuditLogTimeRange): string {
  if (range.dateRange === CUSTOM_AUDIT_LOG_DATE_RANGE) {
    return `between ${format(new Date(range.from), LABEL_FORMAT)} and ${format(new Date(range.to), LABEL_FORMAT)}`;
  }

  const { label } = presetOf(range.dateRange);

  return `in the ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

/** The picker's fields for the range it opens on: a preset fills them from its start until now. */
export function timeRangeDraftOf(range: AuditLogTimeRange, now = Date.now()): TimeRangeDraft {
  const { occurredGte, occurredLte } = occurredRangeOf(range, now);
  const from = new Date(occurredGte);
  const to = occurredLte ? new Date(occurredLte) : new Date(now);

  return {
    fromDate: format(from, DATE_FORMAT),
    fromTime: format(from, TIME_FORMAT),
    toDate: format(to, DATE_FORMAT),
    toTime: format(to, TIME_FORMAT),
  };
}

/**
 * A day clicked on the calendar. With no range or a whole one, it starts a new range of whole days; otherwise it ends
 * the range, or starts it when it comes before the first day clicked.
 */
export function pickDay(draft: TimeRangeDraft, day: Date): TimeRangeDraft {
  const date = format(day, DATE_FORMAT);

  if (!draft.fromDate || draft.toDate) {
    return { fromDate: date, fromTime: '00:00', toDate: '', toTime: '23:59' };
  }

  return date < draft.fromDate ? { ...draft, fromDate: date, toDate: draft.fromDate } : { ...draft, toDate: date };
}

/** A field's date as the start of that day, if it holds one. */
export function dayOf(date: string): Date | undefined {
  const day = parse(date, DATE_FORMAT, new Date());

  return isValid(day) ? day : undefined;
}

/**
 * The custom range the fields describe, or nothing while one is empty, the start is after the end, or either falls
 * outside `bounds`, as a date half typed into a field does on its way to a year such as 2026.
 */
export function customRangeOf(
  draft: TimeRangeDraft,
  bounds?: { earliest: Date; latest: Date }
): AuditLogTimeRange | undefined {
  const from = parse(`${draft.fromDate} ${draft.fromTime}`, `${DATE_FORMAT} ${TIME_FORMAT}`, new Date());
  const to = parse(`${draft.toDate} ${draft.toTime}`, `${DATE_FORMAT} ${TIME_FORMAT}`, new Date());

  if (!isValid(from) || !isValid(to) || from > to) {
    return undefined;
  }

  if (bounds && (from < bounds.earliest || to > bounds.latest)) {
    return undefined;
  }

  // The To field is to the minute, so the range takes in all of that minute.
  return { dateRange: CUSTOM_AUDIT_LOG_DATE_RANGE, from: from.toISOString(), to: endOfMinute(to).toISOString() };
}
