import type { IconType } from 'react-icons';
import { RiCloseLine } from 'react-icons/ri';

type HelpContextChipProps = {
  icon: IconType;
  label: string;
  onRemove: () => void;
};

export function HelpContextChip({ icon: Icon, label, onRemove }: HelpContextChipProps) {
  return (
    <span className="inline-flex h-5 min-w-0 max-w-full items-center gap-1 rounded-6 border border-base bg-base py-0.5 pl-1.5 pr-1 transition-colors hover:border-strong has-[button:focus-visible]:border-strong">
      <Icon aria-hidden className="size-3 shrink-0 text-fg-subtle" />
      <span className="truncate text-[10px] leading-3.5 font-medium text-fg-subtle" title={label}>
        {label}
      </span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Don't include ${label} in questions`}
        className="flex size-3 shrink-0 items-center justify-center rounded-4 text-fg-muted outline-none transition-colors hover:text-fg-subtle focus-visible:text-fg-subtle"
      >
        <RiCloseLine aria-hidden className="size-3" />
      </button>
    </span>
  );
}
