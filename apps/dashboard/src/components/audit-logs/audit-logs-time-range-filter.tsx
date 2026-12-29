import { AUDIT_EVENT_RETENTION_MONTHS } from '@novu/shared';
import { endOfDay, format, isWithinInterval, startOfDay, startOfMonth, subDays } from 'date-fns';
import { CalendarIcon } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { RiCheckLine } from 'react-icons/ri';
import { ActivityCalendar } from '@/components/activity/activity-calendar';
import { Button } from '@/components/primitives/button';
import { FilterBadge } from '@/components/primitives/form/faceted-filter/components/filter-badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/primitives/popover';
import { useDelayedLoading } from '@/hooks/use-delayed-loading';
import {
  AUDIT_LOG_DATE_RANGES,
  type AuditLogTimeRange,
  customRangeOf,
  dayOf,
  pickDay,
  type TimeRangeDraft,
  timeRangeDraftOf,
  timeRangeLabelOf,
} from '@/utils/audit-log-time-range';
import { cn } from '@/utils/ui';

/** Events are kept for 12 months, so the calendar goes back that far. */
const KEPT_FOR_DAYS = 365;
/** How long typing in a date field pauses before the calendar moves to that date's month. */
const TYPING_SETTLES_MS = 600;

const TRIGGER_CLASS_NAME = cn(
  'h-7 rounded-lg border border-neutral-200 bg-white px-1 py-1 pl-1.5 text-neutral-600',
  'hover:border-neutral-300 hover:bg-neutral-50/30 hover:text-neutral-700',
  'ring-0 ring-offset-0 transition-colors duration-200 ease-out'
);

const FIELD_CLASS_NAME = cn(
  'h-8 rounded-lg border border-stroke-soft bg-bg-white px-2 font-mono text-label-xs text-text-strong shadow-xs',
  'outline-none transition duration-200 ease-out focus:ring-[3px] focus:ring-stroke-soft/50',
  // The calendar below picks days, so the fields don't open the browser's own picker.
  '[&::-webkit-calendar-picker-indicator]:hidden'
);

type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** The first day of the week where the browser is set, as its date fields take it: Monday in most of Europe. */
function firstDayOfWeek(): DayOfWeek {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    // 1 is Monday and 7 is Sunday.
    const firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;

    return firstDay ? ((firstDay % 7) as DayOfWeek) : 0;
  } catch {
    return 0;
  }
}

type AuditLogsTimeRangeFilterProps = {
  value: AuditLogTimeRange;
  onChange: (range: AuditLogTimeRange) => void;
  className?: string;
};

/**
 * The Time period filter. A preset applies at once; a custom range is typed into From and To or picked on the
 * calendar, then applied. Times are in the browser's time zone, as the list shows them.
 */
export function AuditLogsTimeRangeFilter({ value, onChange, className }: AuditLogsTimeRangeFilterProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<TimeRangeDraft>(() => timeRangeDraftOf(value));
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [weekStartsOn] = useState(firstDayOfWeek);
  // The day a date field was last typed to, which the calendar shows once typing settles.
  const [typedDay, setTypedDay] = useState<Date>();
  const today = new Date();
  const firstDay = startOfDay(subDays(today, KEPT_FOR_DAYS));
  const customRange = customRangeOf(draft, { earliest: firstDay, latest: endOfDay(today) });
  // A field passes through dates that don't fit while it is typed into, so Apply greys out only once one stays.
  const isApplyDisabled = useDelayedLoading(!customRange, 200) && !customRange;

  useEffect(() => {
    if (!open || !typedDay) {
      return;
    }

    const timer = setTimeout(() => setMonth(startOfMonth(typedDay)), TYPING_SETTLES_MS);

    return () => clearTimeout(timer);
  }, [open, typedDay]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      const nextDraft = timeRangeDraftOf(value);
      setDraft(nextDraft);
      setMonth(startOfMonth(dayOf(nextDraft.toDate) ?? new Date()));
      setTypedDay(undefined);
    }

    setOpen(nextOpen);
  };

  const choose = (range: AuditLogTimeRange) => {
    onChange(range);
    setOpen(false);
  };

  const handleApply = (event: FormEvent) => {
    event.preventDefault();

    if (customRange) {
      choose(customRange);
    }
  };

  /**
   * A date field reports every digit typed, so a year passes through 0002, 0020 and 0202 on its way to 2026. The
   * calendar waits for typing to settle and only goes to a day it shows, so it doesn't jump between months.
   */
  const editDate = (field: 'fromDate' | 'toDate', date: string) => {
    setDraft((current) => ({ ...current, [field]: date }));
    const day = dayOf(date);

    setTypedDay(day && isWithinInterval(day, { start: firstDay, end: today }) ? day : undefined);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="secondary" mode="outline" size="sm" className={cn(TRIGGER_CLASS_NAME, className)}>
          <div className="flex items-center gap-1">
            <CalendarIcon className="h-4 w-4 text-neutral-600" />
            <FilterBadge content={timeRangeLabelOf(value)} size="small" />
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        // Radix holds the end of the fade-out with an inline style it clears on a timer, which can run before React
        // removes the popover when Apply also re-renders the list; it then showed again for a frame. This holds it.
        className="flex w-auto max-w-[calc(100vw-2rem)] overflow-hidden p-0 data-[state=closed]:fill-mode-forwards"
        // Anything clicked after typing a date, such as Apply or a day, keeps the calendar where it is.
        onPointerDownCapture={(event) => {
          if (!(event.target instanceof HTMLInputElement && event.target.type === 'date')) {
            setTypedDay(undefined);
          }
        }}
      >
        <div className="flex w-[148px] shrink-0 flex-col gap-0.5 border-r border-stroke-soft p-1.5">
          {AUDIT_LOG_DATE_RANGES.map((preset) => {
            const isSelected = value.dateRange === preset.value;

            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => choose({ dateRange: preset.value, from: '', to: '' })}
                className={cn(
                  'flex h-8 w-full shrink-0 items-center gap-1.5 rounded-lg px-2 text-left text-label-xs font-medium',
                  'transition-colors duration-200 ease-out',
                  isSelected ? 'bg-bg-weak text-text-strong' : 'text-text-sub hover:bg-bg-weak'
                )}
              >
                <RiCheckLine
                  className={cn(
                    'size-4 shrink-0 transition-opacity duration-150 ease-out',
                    isSelected ? 'opacity-100' : 'opacity-0'
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{preset.label}</span>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleApply} className="flex flex-col">
          <div className="flex flex-col gap-2 px-3 pt-3">
            <TimeRangeField
              label="From"
              date={draft.fromDate}
              time={draft.fromTime}
              minDate={format(firstDay, 'yyyy-MM-dd')}
              maxDate={format(today, 'yyyy-MM-dd')}
              onDateChange={(date) => editDate('fromDate', date)}
              onTimeChange={(fromTime) => setDraft((current) => ({ ...current, fromTime }))}
            />
            <TimeRangeField
              label="To"
              date={draft.toDate}
              time={draft.toTime}
              minDate={format(firstDay, 'yyyy-MM-dd')}
              maxDate={format(today, 'yyyy-MM-dd')}
              onDateChange={(date) => editDate('toDate', date)}
              onTimeChange={(toTime) => setDraft((current) => ({ ...current, toTime }))}
            />
          </div>

          <ActivityCalendar
            size="sm"
            mode="range"
            fixedWeeks
            weekStartsOn={weekStartsOn}
            month={month}
            onMonthChange={setMonth}
            startMonth={firstDay}
            endMonth={today}
            selected={{ from: dayOf(draft.fromDate), to: dayOf(draft.toDate) }}
            onSelect={(_, day) => setDraft((current) => pickDay(current, day))}
            disabled={[{ after: today }, { before: firstDay }]}
            className="px-3 pb-2 pt-2.5"
          />

          <div className="flex items-center justify-end gap-2 border-t border-stroke-soft px-3 py-2.5">
            {/* Where the retention limit matters: the calendar stops there. */}
            <span className="mr-auto text-paragraph-xs text-text-soft">
              Up to {AUDIT_EVENT_RETENTION_MONTHS} months back
            </span>
            <Button type="button" variant="secondary" mode="outline" size="2xs" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="2xs" disabled={isApplyDisabled}>
              Apply
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

type TimeRangeFieldProps = {
  label: string;
  date: string;
  time: string;
  minDate: string;
  maxDate: string;
  onDateChange: (date: string) => void;
  onTimeChange: (time: string) => void;
};

function TimeRangeField({ label, date, time, minDate, maxDate, onDateChange, onTimeChange }: TimeRangeFieldProps) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-8 shrink-0 text-label-xs font-medium text-text-sub">{label}</span>
      <input
        type="date"
        aria-label={`${label} date`}
        value={date}
        min={minDate}
        max={maxDate}
        onChange={(event) => onDateChange(event.target.value)}
        className={cn(FIELD_CLASS_NAME, 'min-w-0 flex-1')}
      />
      <input
        type="time"
        aria-label={`${label} time`}
        value={time}
        onChange={(event) => onTimeChange(event.target.value)}
        className={cn(FIELD_CLASS_NAME, 'w-[76px] shrink-0')}
      />
    </div>
  );
}
