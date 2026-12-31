import type { ReactNode } from 'react';

export function RequiredFieldLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="text-fg-base flex items-center gap-px text-label-xsmall-plus">
      <span>{children}</span>
      <span className="text-primary-base text-label-medium-plus leading-5 tracking-tight" aria-hidden>
        *
      </span>
      <span className="sr-only">(required)</span>
    </label>
  );
}
