import { useRef, useState } from 'react';
import { RiArrowDownSLine, RiCheckLine, RiSearchLine, RiTimeLine } from 'react-icons/ri';
import { useTimezoneSelect } from 'react-timezone-select';
import { cn } from '@/utils/ui';
import { Button, ButtonProps } from '../primitives/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../primitives/command';
import { Popover, PopoverContent, PopoverTrigger } from '../primitives/popover';
import TruncatedText from '../truncated-text';

type TimezoneSelectProps = ButtonProps & {
  value?: string;
  disabled?: boolean;
  readOnly?: boolean;
  onChange: (val: string) => void;
};

export function TimezoneSelect(props: TimezoneSelectProps) {
  const { value, disabled, readOnly, onChange, className, ...rest } = props;
  const [open, setOpen] = useState(false);
  const { options, parseTimezone } = useTimezoneSelect({ labelStyle: 'abbrev', displayValue: 'UTC' });
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollId = useRef<ReturnType<typeof setTimeout> | null>(null);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="secondary"
          mode="outline"
          className={cn(
            'flex h-8 w-full items-center gap-1 truncate rounded-lg border border-base px-3 text-left shadow-xs focus:z-10 [&:disabled:not(.loading)]:shadow-none',
            className
          )}
          disabled={disabled || readOnly}
          {...rest}
        >
          <div className="flex max-w-full flex-1 items-center gap-1 overflow-hidden">
            <div>
              <RiTimeLine className="size-4 text-fg-muted" />
            </div>
            {value ? (
              <TruncatedText className="text-foreground w-full min-w-0 flex-1 text-label-xsmall font-normal text-fg-base">
                {parseTimezone(value)?.label ?? value}
              </TruncatedText>
            ) : (
              <TruncatedText className="w-full min-w-0 flex-1 text-label-xsmall font-normal text-fg-muted">
                Search timezone...
              </TruncatedText>
            )}
            <RiArrowDownSLine
              className={cn('ml-auto size-4 opacity-50', disabled || readOnly ? 'hidden' : 'opacity-100')}
            />
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent portal={false} className="w-[300px] rounded-lg p-0" side="bottom" align="start">
        <Command>
          <CommandInput
            placeholder="Search timezone..."
            inputRootClassName="rounded-b-none before:ring-0 before:border-b before:border-neutral-200 has-[input:focus]:shadow-none focus-within:shadow-none"
            inlineLeadingNode={<RiSearchLine className="size-4 text-fg-muted" />}
            autoComplete="off"
            /**
             * Scroll to top bug workaround: https://github.com/pacocoursey/cmdk/issues/233#issuecomment-2015998940
             */
            onValueChange={() => {
              if (scrollId.current) {
                // clear pending scroll
                clearTimeout(scrollId.current);
              }

              // the setTimeout is used to create a new task
              // this is to make sure that we don't scroll until the user is done typing
              // you can tweak the timeout duration ofc
              scrollId.current = setTimeout(() => {
                // inside your list select the first group and scroll to the top
                const div = listRef.current;
                div?.scrollTo({ top: 0, behavior: 'smooth' });
              }, 0);
            }}
          />
          <CommandList ref={listRef}>
            <CommandEmpty>No timezone found.</CommandEmpty>

            <CommandGroup className="rounded-md p-2">
              {options.map((item) => (
                <CommandItem
                  className={cn('cursor-pointer', {
                    'bg-base-hover': value === item.value,
                  })}
                  onSelect={() => {
                    const parsedValue = parseTimezone(item.value);
                    onChange(parsedValue.value);
                    setOpen(false);
                  }}
                  key={item.value}
                >
                  {item.label}
                  <RiCheckLine className={`ml-auto size-4 ${value === item.value ? 'opacity-100' : 'opacity-0'}`} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
