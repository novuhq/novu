import { format, isAfter, isBefore, startOfMonth } from 'date-fns';
import { useReducedMotion } from 'motion/react';
import { createContext, useContext, useMemo } from 'react';
import {
  DayPicker,
  type DayPickerProps,
  getDefaultClassNames,
  type MonthCaptionProps,
  useDayPicker,
} from 'react-day-picker';
import { RiArrowLeftSLine, RiArrowRightSLine } from 'react-icons/ri';
import { cn } from '@/utils/ui';

type CalendarSize = 'md' | 'sm';

const SIZES: Record<
  CalendarSize,
  Record<'month' | 'caption' | 'navIcon' | 'weekday' | 'week' | 'day' | 'dayButton' | 'rangeStart' | 'rangeEnd', string>
> = {
  md: {
    month: 'w-[288px] p-2',
    caption: 'mb-2 rounded-lg p-1.5',
    navIcon: 'size-[18px]',
    weekday: 'w-10 py-2 text-label-xsmall-plus',
    week: 'mt-1',
    day: 'size-10',
    dayButton: 'size-10 rounded-lg',
    rangeStart: 'rounded-l-lg',
    rangeEnd: 'rounded-r-lg',
  },
  sm: {
    month: 'w-[224px]',
    caption: 'mb-1 rounded-md p-1',
    navIcon: 'size-4',
    weekday: 'w-8 pb-1.5 pt-1 text-[10px] leading-3.5 font-medium',
    week: 'mt-0.5',
    day: 'size-8',
    dayButton: 'size-8 rounded-md',
    rangeStart: 'rounded-l-md',
    rangeEnd: 'rounded-r-md',
  },
};

type CalendarContextValue = {
  size: CalendarSize;
  /** The first and last months the arrows go to. */
  startMonth?: Date;
  endMonth?: Date;
};

const CalendarContext = createContext<CalendarContextValue>({ size: 'md' });

/** Marks a range's days between its first and last. */
const RANGE_MIDDLE = 'calendar-range-middle';

function NavButton({
  direction,
  target,
  onNavigate,
}: {
  direction: 'previous' | 'next';
  target: Date | undefined;
  onNavigate: (month: Date) => void;
}) {
  const { size, startMonth, endMonth } = useContext(CalendarContext);
  const Icon = direction === 'previous' ? RiArrowLeftSLine : RiArrowRightSLine;
  const isOutOfRange =
    !target ||
    (startMonth !== undefined && isBefore(target, startOfMonth(startMonth))) ||
    (endMonth !== undefined && isAfter(target, startOfMonth(endMonth)));

  return (
    <button
      type="button"
      aria-label={direction === 'previous' ? 'Go to previous month' : 'Go to next month'}
      disabled={isOutOfRange}
      onClick={() => target && !isOutOfRange && onNavigate(target)}
      className={cn(
        'flex items-center justify-center rounded-md bg-base p-px text-fg-subtle shadow-xs',
        'transition-[color,opacity] duration-150 ease-out hover:text-fg-base disabled:opacity-40',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-base'
      )}
    >
      <Icon className={SIZES[size].navIcon} />
    </button>
  );
}

function NavSpacer() {
  const { size } = useContext(CalendarContext);

  return <span aria-hidden className={cn('shrink-0', size === 'sm' ? 'size-[18px]' : 'size-5')} />;
}

/**
 * The month's bar. When months change, only the name fades into the next one: it is what `data-animated-caption`
 * marks, and it stays above the outgoing month's copy of the bar, which covers this one while it slides away.
 */
function CalendarMonthCaption({
  calendarMonth,
  displayIndex,
  className,
  'data-animated-caption': animatedCaption,
  ...props
}: MonthCaptionProps & { 'data-animated-caption'?: string }) {
  const { goToMonth, months, nextMonth, previousMonth } = useDayPicker();
  const { size } = useContext(CalendarContext);

  return (
    <div
      {...props}
      className={cn('flex w-full items-center justify-center gap-1.5 bg-subtle', SIZES[size].caption, className)}
    >
      {displayIndex === 0 ? (
        <NavButton direction="previous" target={previousMonth} onNavigate={goToMonth} />
      ) : (
        <NavSpacer />
      )}
      <span
        data-animated-caption={animatedCaption}
        className="relative z-10 min-w-0 flex-1 text-center text-label-xsmall-plus text-fg-subtle"
      >
        {format(calendarMonth.date, 'MMMM yyyy')}
      </span>
      {displayIndex === months.length - 1 ? (
        <NavButton direction="next" target={nextMonth} onNavigate={goToMonth} />
      ) : (
        <NavSpacer />
      )}
    </div>
  );
}

type ActivityCalendarProps = DayPickerProps & {
  /** `sm` sizes days like the fields around them, for a calendar in a compact popover. */
  size?: CalendarSize;
};

/**
 * `startMonth` and `endMonth` limit only the arrows here: the picker would hide the days around them, and the
 * neighbouring months' days fill out the weeks instead, dimmed, and unpicked while `disabled` covers them.
 */
export function ActivityCalendar({
  className,
  classNames,
  showOutsideDays = true,
  components,
  size = 'md',
  animate = true,
  startMonth,
  endMonth,
  ...props
}: ActivityCalendarProps) {
  const defaultClassNames = getDefaultClassNames();
  const sizes = SIZES[size];
  const prefersReducedMotion = useReducedMotion();
  const context = useMemo(() => ({ size, startMonth, endMonth }), [size, startMonth, endMonth]);

  return (
    <CalendarContext.Provider value={context}>
      <DayPicker
        showOutsideDays={showOutsideDays}
        hideNavigation
        // Months slide in and out; each animation is one class, which the picker adds and removes itself.
        animate={animate && !prefersReducedMotion}
        className={cn('bg-base p-2', className)}
        classNames={{
          root: cn('w-fit', defaultClassNames.root),
          months: cn('flex gap-0 divide-x divide-base', defaultClassNames.months),
          month: cn(sizes.month, defaultClassNames.month),
          month_grid: cn('w-full border-collapse', defaultClassNames.month_grid),
          weekdays: cn('flex', defaultClassNames.weekdays),
          weekday: cn('text-center font-medium uppercase text-fg-muted', sizes.weekday, defaultClassNames.weekday),
          week: cn('flex w-full', sizes.week, defaultClassNames.week),
          // The range's band fades in and out with the picked days.
          day: cn('relative p-0 text-center transition-colors duration-150 ease-out', sizes.day, defaultClassNames.day),
          day_button: cn(
            'font-mono text-label-xsmall-plus font-medium text-fg-subtle transition-colors duration-150 ease-out hover:bg-subtle',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-base',
            sizes.dayButton,
            defaultClassNames.day_button
          ),
          // A range's days in between are selected too, but drawn on its band, as range_middle says. Tailwind reads `_`
          // in a selector as a space, so they are told apart by RANGE_MIDDLE rather than by `rdp-range_middle`, and it
          // only builds classes spelled out in full.
          selected: cn(
            '[&:not(.calendar-range-middle)>button]:bg-primary-base',
            '[&:not(.calendar-range-middle)>button]:text-fg-on-color',
            '[&:not(.calendar-range-middle)>button]:hover:bg-primary-base',
            defaultClassNames.selected
          ),
          range_start: cn(
            'bg-primary-alpha-10 [&>button]:bg-primary-base [&>button]:text-fg-on-color',
            sizes.rangeStart,
            defaultClassNames.range_start
          ),
          range_middle: cn(
            RANGE_MIDDLE,
            'bg-primary-alpha-10 [&>button]:hover:bg-primary-alpha-16',
            // Another month's day in the range stays dimmed.
            '[&:not(.rdp-outside)>button]:text-primary-base',
            defaultClassNames.range_middle
          ),
          range_end: cn(
            'bg-primary-alpha-10 [&>button]:bg-primary-base [&>button]:text-fg-on-color',
            sizes.rangeEnd,
            defaultClassNames.range_end
          ),
          today: cn('[&>button]:font-bold [&>button]:text-primary-base', defaultClassNames.today),
          outside: cn('[&>button]:text-fg-disabled', defaultClassNames.outside),
          disabled: cn(
            '[&>button]:cursor-not-allowed [&>button]:text-fg-disabled [&>button]:hover:bg-transparent',
            defaultClassNames.disabled
          ),
          hidden: cn('invisible', defaultClassNames.hidden),
          weeks_before_enter: 'animate-calendar-in-from-left',
          weeks_before_exit: 'animate-calendar-out-to-left',
          weeks_after_enter: 'animate-calendar-in-from-right',
          weeks_after_exit: 'animate-calendar-out-to-right',
          caption_before_enter: 'animate-calendar-fade-in',
          caption_before_exit: 'animate-calendar-fade-out',
          caption_after_enter: 'animate-calendar-fade-in',
          caption_after_exit: 'animate-calendar-fade-out',
          ...classNames,
        }}
        components={{
          MonthCaption: CalendarMonthCaption,
          ...components,
        }}
        {...props}
      />
    </CalendarContext.Provider>
  );
}
