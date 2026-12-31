import { CopyButton } from '@/components/primitives/copy-button';
import { cn } from '@/utils/ui';

type CopyableEmailAddressProps = {
  email: string;
  className?: string;
};

export function CopyableEmailAddress({ email, className }: CopyableEmailAddressProps) {
  return (
    <div
      className={cn(
        'border-base bg-base nv-no-scrollbar inline-flex h-8 w-fit max-w-full items-center overflow-x-auto rounded-lg border shadow-xs',
        className
      )}
    >
      <span className="text-fg-subtle text-label-xsmall-plus px-2 font-mono whitespace-nowrap">{email}</span>
      <CopyButton
        size="2xs"
        valueToCopy={email}
        className="border-base size-8 shrink-0 justify-center rounded-none border-l"
      />
    </div>
  );
}
