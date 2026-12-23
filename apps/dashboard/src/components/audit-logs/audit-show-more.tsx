import { useId, useState } from 'react';
import { RiArrowDownSLine } from 'react-icons/ri';
import { cn } from '@/utils/ui';

/**
 * The items of a list past its first few: shut behind "Show N more" until opened, and "Show less" shuts them again.
 * They slide open and shut by their own height, are out of reach while shut, and render only once first opened.
 */
export function MoreItems({
  label,
  className,
  children,
}: {
  label: React.ReactNode;
  /** Such as the space above the button: a margin, as padding would show the first item while the items are shut. */
  className?: string;
  children: React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const regionId = useId();

  return (
    <>
      <div
        className={cn(
          // The items never anchor the scroll, so while they shut above "Show less" the browser keeps the button in place.
          // The grid clips them, not their row: mid-animation Chrome sizes the row shorter than the grid, and clipping
          // at the row would show an empty band above the button.
          'grid overflow-hidden transition-[grid-template-rows] duration-200 ease-out [overflow-anchor:none]',
          'motion-reduce:transition-none',
          isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
          className
        )}
      >
        <div id={regionId} className="min-h-0" inert={!isOpen}>
          {hasOpened && children}
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          setHasOpened(true);
          setIsOpen(!isOpen);
        }}
        aria-expanded={isOpen}
        aria-controls={regionId}
        className="border-stroke-soft text-text-sub hover:text-text-strong text-label-xs hover:bg-bg-weak flex w-full items-center justify-center gap-1 border-t px-3.5 py-2.5 transition-colors duration-150 ease-out motion-reduce:transition-none"
      >
        <span>{isOpen ? 'Show less' : label}</span>
        <RiArrowDownSLine
          aria-hidden
          className={cn(
            'text-text-soft size-4 transition-transform duration-200 ease-out motion-reduce:transition-none',
            isOpen && 'rotate-180'
          )}
        />
      </button>
    </>
  );
}
