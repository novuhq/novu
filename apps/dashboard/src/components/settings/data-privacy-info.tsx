import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { RiInformation2Line } from 'react-icons/ri';
import { Tooltip, TooltipArrow, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { cn } from '@/utils/ui';

/**
 * An ⓘ that explains a setting on hover, with a title over the explanation. Without a title, `label` names the ⓘ for
 * screen readers and the explanation carries its own headings. `description` sits right under the title.
 */
export function DataPrivacyInfo({
  title,
  label = title,
  description,
  children,
}: { description?: ReactNode; children?: ReactNode } & (
  | { title: string; label?: string }
  | { title?: undefined; label: string }
)) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="text-icon-soft hover:text-icon-sub flex size-4 shrink-0 items-center justify-center"
        >
          <RiInformation2Line className="size-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent
        variant="light"
        size="lg"
        side="bottom"
        align="start"
        sideOffset={4}
        alignOffset={-12}
        className="text-paragraph-xs text-text-sub border-stroke-soft rounded-8 flex flex-col gap-2 px-3 pb-3 pt-2.5 leading-[1.6] shadow-[0_0_0_1px_#00000014,0_2px_4px_#00000014,0_4px_8px_#00000014]"
      >
        {(title || description) && (
          <div className="flex flex-col gap-1">
            {title && <span className="text-label-xs text-text-strong">{title}</span>}
            {description && <p>{description}</p>}
          </div>
        )}
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

/** A one-line light tooltip with a tail pointing at its trigger, such as why a control is read only. */
export function DataPrivacyTooltipContent({
  className,
  children,
  sideOffset = 2,
  ...props
}: ComponentPropsWithoutRef<typeof TooltipContent>) {
  return (
    <TooltipContent
      variant="light"
      sideOffset={sideOffset}
      className={cn(
        'border-stroke-soft rounded-4 text-paragraph-xs text-text-strong whitespace-nowrap px-1.5 py-0.5 shadow-[0_12px_24px_0_#0e121b0f,0_1px_2px_0_#0e121b08]',
        className
      )}
      {...props}
    >
      {children}
      <TooltipArrow asChild variant="light" width={8} height={4}>
        <svg viewBox="0 0 8 4" className="-translate-y-px overflow-visible">
          <path d="M0 0L4 4L8 0" className="fill-bg-white stroke-stroke-soft" />
        </svg>
      </TooltipArrow>
    </TooltipContent>
  );
}

/** A word, a field name or `[filtered]`, in code type. It takes the surrounding text's colour unless given one. */
export function Code({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cn('font-code text-code-xs font-normal tracking-normal', className)}>{children}</code>;
}
