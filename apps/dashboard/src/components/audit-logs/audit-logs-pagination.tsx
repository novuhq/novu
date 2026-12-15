import { RiArrowDownSLine, RiArrowLeftSLine, RiArrowRightSLine, RiHistoryLine } from 'react-icons/ri';
import { Button } from '@/components/primitives/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/primitives/select';
import { cn } from '@/utils/ui';

/** A half of the design's 80×32 previous/next group; a disabled one stays white with a light arrow. */
const PAGE_BUTTON =
  'h-full w-[39px] rounded-none border-0 p-1.5 text-icon-sub hover:text-icon-strong [&:disabled:not(.loading)]:bg-transparent [&:disabled:not(.loading)]:text-icon-disabled';

type AuditLogsPaginationProps = {
  pageSize: number;
  pageSizeOptions: readonly number[];
  hasPreviousPage: boolean;
  hasNextPage: boolean;
  onPreviousPage: () => void;
  onNextPage: () => void;
  onPageSizeChange: (pageSize: number) => void;
};

/** The bar under the audit log: how long events are kept, the previous/next pages, and the page size. */
export function AuditLogsPagination({
  pageSize,
  pageSizeOptions,
  hasPreviousPage,
  hasNextPage,
  onPreviousPage,
  onNextPage,
  onPageSizeChange,
}: AuditLogsPaginationProps) {
  return (
    <div className="flex h-8 shrink-0 items-center">
      {/* The padding sits inside the third, so the previous/next group stays centered. */}
      <div className="flex min-w-0 flex-1">
        <p className="text-label-xs text-text-soft flex items-center gap-1 px-2">
          <RiHistoryLine className="text-icon-soft size-4 shrink-0" />
          Events are kept for 12 months
        </p>
      </div>
      <div className="flex flex-1 justify-center">
        <div className="border-stroke-soft bg-bg-white flex h-8 overflow-hidden rounded-8 border">
          <Button
            variant="secondary"
            mode="ghost"
            size="2xs"
            className={cn(PAGE_BUTTON, 'border-stroke-soft border-r')}
            disabled={!hasPreviousPage}
            onClick={onPreviousPage}
            aria-label="Go to previous page"
          >
            <RiArrowLeftSLine className="size-5" />
          </Button>
          <Button
            variant="secondary"
            mode="ghost"
            size="2xs"
            className={PAGE_BUTTON}
            disabled={!hasNextPage}
            onClick={onNextPage}
            aria-label="Go to next page"
          >
            <RiArrowRightSLine className="size-5" />
          </Button>
        </div>
      </div>
      <div className="flex flex-1 justify-end">
        <Select value={String(pageSize)} onValueChange={(value) => onPageSizeChange(Number(value))}>
          <SelectTrigger
            size="2xs"
            aria-label="Events per page"
            rightIcon={<RiArrowDownSLine className="text-icon-soft size-5" />}
            className="border-stroke-soft bg-bg-white h-8 w-auto gap-0.5 rounded-8 py-1.5 pl-2.5 pr-1.5 shadow-xs"
          >
            <SelectValue>
              <span className="text-label-xs text-text-sub">{pageSize} / page</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {pageSizeOptions.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
