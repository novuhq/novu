import { HIDDEN_VALUE } from '@novu/shared';
import { RiLockLine } from 'react-icons/ri';
import { Tooltip, TooltipTrigger } from '@/components/primitives/tooltip';
import { DataPrivacyTooltipContent } from '@/components/settings/data-privacy-info';
import { cn } from '@/utils/ui';
import { HIDDEN_VALUE_TOOLTIP } from './hidden-data-copy';

type HiddenValueProps = {
  /** False for the bare subscriber style (conversations): `••••••` without the lock. */
  icon?: boolean;
  /** False drops the background and its padding, as next to a participant's hidden avatar. */
  background?: boolean;
  className?: string;
};

/**
 * A value Hide replaced, in place of the value: `••••••` in code type, with a lock, explaining on hover who can see it.
 * Draw it wherever the API sent `••••••` (`isHiddenValue`); keys and labels around it stay as they are.
 */
export function HiddenValue({ icon = true, background = true, className }: HiddenValueProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'text-neutral-500 font-code text-code-label-xsmall-plus inline-flex shrink-0 items-center gap-0.5 tracking-[-0.02em]',
            background && 'bg-subtle rounded-4 px-1',
            className
          )}
        >
          {icon && <RiLockLine className="size-3 shrink-0" aria-hidden />}
          <span aria-hidden>{HIDDEN_VALUE}</span>
          <span className="sr-only">Hidden</span>
        </span>
      </TooltipTrigger>
      <DataPrivacyTooltipContent>{HIDDEN_VALUE_TOOLTIP}</DataPrivacyTooltipContent>
    </Tooltip>
  );
}
