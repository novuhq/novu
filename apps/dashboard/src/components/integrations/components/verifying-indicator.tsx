import { cn } from '@/utils/ui';

/** The dots of the design's 4×4 "pattern" loader, as [column, row, opacity]; they pulse in turn while it runs. */
const DOTS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 0.15],
  [1, 2, 0.4],
  [2, 2, 0.65],
  [3, 2, 0.4],
  [1, 3, 0.55],
  [3, 3, 0.65],
  [4, 3, 0.55],
  [2, 4, 0.15],
  [3, 4, 0.15],
];

/** A small dot-grid loader, sized like a 15px icon, e.g. next to "Verifying…". */
export function VerifyingIndicator({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('relative inline-flex size-[15px] shrink-0 items-center justify-center', className)}
    >
      <span className="grid grid-cols-4 grid-rows-4 gap-[1.5px]">
        {DOTS.map(([column, row, opacity], index) => (
          <span
            key={`${column}-${row}`}
            className="bg-text-strong size-[2px] animate-pulse rounded-[1px] motion-reduce:animate-none"
            style={{ gridColumn: column, gridRow: row, opacity, animationDelay: `${index * 110}ms` }}
          />
        ))}
      </span>
    </span>
  );
}
