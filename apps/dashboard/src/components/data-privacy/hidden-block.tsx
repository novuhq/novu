import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/utils/ui';
import { HIDDEN_BLOCK_BODY, HIDDEN_BLOCK_TITLE } from './hidden-data-copy';

type HiddenBlockProps = {
  title?: ReactNode;
  body?: ReactNode;
  className?: string;
};

/**
 * A whole block Hide hid, drawn in its place without its keys, filling the width. Only where a screen draws one, such as
 * a subscriber's custom data or Slack connections; elsewhere each hidden value is a `HiddenValue`.
 */
export function HiddenBlock({ title = HIDDEN_BLOCK_TITLE, body = HIDDEN_BLOCK_BODY, className }: HiddenBlockProps) {
  return (
    <div className={cn('bg-subtle rounded-8 flex w-full items-center gap-3 py-3 pl-3 pr-3.5', className)}>
      <span className="bg-base border-base rounded-6 flex size-9 shrink-0 items-center justify-center border">
        <Lock className="text-fg-muted size-3.5" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-label-xsmall-plus text-fg-base">{title}</span>
        <span className="text-paragraph-xsmall text-fg-muted">{body}</span>
      </div>
    </div>
  );
}
