import { type ButtonHTMLAttributes, forwardRef, type ReactElement, type ReactNode, useState } from 'react';
import type { IconType } from 'react-icons';
import { RiAddLine, RiFileCopyLine, RiStackLine } from 'react-icons/ri';
import { cn } from '@/utils/ui';

type OverrideActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconType;
};

const OverrideActionButton = forwardRef<HTMLButtonElement, OverrideActionButtonProps>(
  ({ icon: Icon, className, children, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      className={cn(
        'border-base bg-base text-[10px] leading-3.5 font-medium text-fg-base hover:bg-subtle flex items-center gap-1 rounded-[5px] border py-[3px] pl-1.5 pr-2 transition-colors',
        className
      )}
      {...props}
    >
      <Icon className="text-fg-subtle size-3" />
      {children}
    </button>
  )
);
OverrideActionButton.displayName = 'OverrideActionButton';

/** Free-form providers have no field list to pick from, so the key is typed in place instead. */
function InlineKeyInput({ onSubmit, onCancel }: { onSubmit: (key: string) => void; onCancel: () => void }) {
  const [key, setKey] = useState('');

  return (
    <div className="border-base bg-base focus-within:border-neutral-950 flex items-center gap-1 rounded-[5px] border py-[3px] pl-1.5 pr-2">
      <RiAddLine className="text-fg-subtle size-3 shrink-0" />
      <input
        // biome-ignore lint/a11y/noAutofocus: opened by an explicit "Add key" click
        autoFocus
        aria-label="New key name"
        value={key}
        placeholder="key_name"
        className="text-[10px] leading-[15px] tracking-[-0.0125em] font-normal font-code text-fg-base placeholder:text-fg-muted w-24 bg-transparent outline-none"
        onChange={(event) => setKey(event.target.value)}
        onBlur={() => {
          if (!key.trim()) {
            onCancel();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && key.trim()) {
            event.preventDefault();
            onSubmit(key.trim());
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
      />
    </div>
  );
}

type OverrideEmptyStateProps = {
  message: string;
  canEdit: boolean;
  /** Wraps the "Add key" button in the provider's field picker; without it the key is typed in place. */
  renderFieldPicker?: (trigger: ReactElement) => ReactNode;
  onAddKey: (key: string) => void;
  onCopyInheritedKeys?: () => void;
};

export function OverrideEmptyState({
  message,
  canEdit,
  renderFieldPicker,
  onAddKey,
  onCopyInheritedKeys,
}: OverrideEmptyStateProps) {
  const [isTypingKey, setIsTypingKey] = useState(false);

  const renderAddKey = () => {
    if (renderFieldPicker) {
      return renderFieldPicker(<OverrideActionButton icon={RiAddLine}>Add key</OverrideActionButton>);
    }

    if (isTypingKey) {
      return <InlineKeyInput onSubmit={onAddKey} onCancel={() => setIsTypingKey(false)} />;
    }

    return (
      <OverrideActionButton icon={RiAddLine} onClick={() => setIsTypingKey(true)}>
        Add key
      </OverrideActionButton>
    );
  };

  return (
    <div className="border-base bg-base flex flex-col items-center gap-2.5 rounded-md border px-4 py-6">
      <RiStackLine className="text-fg-muted size-[18px]" />
      <p className="text-paragraph-xsmall text-fg-subtle w-[240px] text-center">{message}</p>
      {canEdit && (
        <div className="flex items-start gap-1.5">
          {renderAddKey()}
          {onCopyInheritedKeys && (
            <OverrideActionButton icon={RiFileCopyLine} onClick={onCopyInheritedKeys}>
              Copy inherited keys
            </OverrideActionButton>
          )}
        </div>
      )}
    </div>
  );
}
