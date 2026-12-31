import { ChevronDown } from 'lucide-react';
import { ReactNode, useState } from 'react';
import { RiInformation2Line } from 'react-icons/ri';
import { cn } from '@/utils/ui';

interface ActivityDetailCardProps {
  title: ReactNode;
  timestamp?: string;
  expandable?: boolean;
  open?: boolean;
  children?: ReactNode;
  footer?: string | null;
}

export function ActivityDetailCard({
  title,
  timestamp,
  expandable = false,
  open,
  children,
  footer,
}: ActivityDetailCardProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isExpanded = open ?? internalOpen;

  return (
    <div className="border w-full overflow-hidden rounded-lg border border-neutral-100">
      <div
        className={cn('group flex w-full items-center px-3 py-2 hover:bg-neutral-50', expandable && 'cursor-pointer')}
        onClick={expandable ? () => setInternalOpen(!internalOpen) : undefined}
      >
        <span className="text-fg-base flex-1 text-left text-label-xsmall-plus">{title}</span>
        <div className="flex items-center gap-2 pl-3">
          {timestamp && (
            <span className="text-xs text-neutral-500 opacity-0 transition-opacity group-hover:opacity-100">
              {timestamp}
            </span>
          )}
          {expandable && (
            <ChevronDown className={cn('h-4 w-4 text-neutral-500 transition-transform', isExpanded && 'rotate-180')} />
          )}
        </div>
      </div>
      {isExpanded && children && (
        <>
          <div className="border-t border-neutral-200 bg-neutral-50 p-3">
            <div className="text-fg-subtle text-xs">
              <div className="overflow-x-auto">{children}</div>
            </div>
          </div>
          {footer && (
            <div className="flex gap-2 items-center border-t border-neutral-200 bg-transparent py-1 px-2">
              <RiInformation2Line className="size-4 text-fg-muted" />
              <span className="text-label-xsmall-plus text-fg-muted truncate" title={footer}>
                {footer}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
