import { useEffect, useRef, useState } from 'react';
import { RiCheckLine, RiFileCopyLine } from 'react-icons/ri';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { cn } from '@/utils/ui';
import { Button } from '../../primitives/button';

const COPIED_MS = 1500;

/** Copies a prompt and says so for a moment. The caller renders the control. */
function useCopyPrompt(prompt: string, onCopied?: () => void) {
  const [isCopied, setIsCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      showErrorToast('Could not copy the prompt. Copy it by hand from the docs.');

      return;
    }

    setIsCopied(true);
    onCopied?.();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIsCopied(false), COPIED_MS);
  };

  return { isCopied, copy };
}

type CopyPromptProps = {
  prompt: string;
  onCopied?: () => void;
  className?: string;
};

/** The quiet "Copy prompt" under a step's main action. */
export function CopyPromptLink({ prompt, onCopied, className }: CopyPromptProps) {
  const { isCopied, copy } = useCopyPrompt(prompt, onCopied);
  const Icon = isCopied ? RiCheckLine : RiFileCopyLine;

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={cn(
        'text-fg-subtle hover:text-fg-base text-label-xsmall-plus flex cursor-pointer items-center gap-1 transition-colors',
        className
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span aria-live="polite">{isCopied ? 'Copied' : 'Copy prompt'}</span>
    </button>
  );
}

/** The full-width "Copy prompt" at the bottom of a card. */
export function CopyPromptButton({ prompt, onCopied, className }: CopyPromptProps) {
  const { isCopied, copy } = useCopyPrompt(prompt, onCopied);

  return (
    <Button
      variant="secondary"
      mode="outline"
      size="xs"
      className={cn('w-full', className)}
      leadingIcon={isCopied ? RiCheckLine : RiFileCopyLine}
      onClick={() => void copy()}
    >
      <span aria-live="polite">{isCopied ? 'Copied' : 'Copy prompt'}</span>
    </Button>
  );
}
