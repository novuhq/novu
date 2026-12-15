import type { ReactNode } from 'react';
import { RiInformation2Line } from 'react-icons/ri';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';

/**
 * An ⓘ that explains a setting on hover, with a title over the explanation. Without a title, `label` names the ⓘ for
 * screen readers and the explanation carries its own headings.
 */
export function DataPrivacyInfo({
  title,
  label = title,
  children,
}: { children: ReactNode } & ({ title: string; label?: string } | { title?: undefined; label: string })) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} className="text-icon-soft hover:text-icon-sub shrink-0">
          <RiInformation2Line className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent variant="light" size="lg" className="text-paragraph-xs text-text-sub flex flex-col gap-2">
        {title && <span className="text-label-xs text-text-strong">{title}</span>}
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

/** A word, a field name or `[filtered]`, in code type. */
export function Code({ children }: { children: ReactNode }) {
  return <code className="font-code text-code-xs text-text-sub">{children}</code>;
}
