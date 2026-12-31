// AlignUI Textarea v0.0.0

import * as React from 'react';
import { cn } from '../../utils/ui';

const TEXTAREA_ROOT_NAME = 'TextareaRoot';
const TEXTAREA_NAME = 'Textarea';
const TEXTAREA_RESIZE_HANDLE_NAME = 'TextareaResizeHandle';
const TEXTAREA_COUNTER_NAME = 'TextareaCounter';

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
    hasError?: boolean;
    simple?: boolean;
  }
>(({ className, hasError, simple, disabled, ...rest }, forwardedRef) => {
  return (
    <textarea
      className={cn(
        [
          // base
          'text-paragraph-xsmall text-fg-base block w-full resize-none outline-hidden',
          !simple && ['pointer-events-auto h-full min-h-[82px] bg-transparent pl-3 pr-2.5 pt-2.5'],
          simple && [
            'bg-base shadow-regular-xs min-h-28 rounded-xl px-3 py-2.5',
            'ring-border-base ring-1 ring-inset',
            'transition duration-200 ease-out',
            // hover
            'hover:not-focus:bg-subtle',
            !hasError && [
              // hover
              'hover:not-focus:ring-transparent',
              // focus
              'focus:border-base focus:ring-border-base/50 focus:ring-[3px]',
            ],
            hasError && [
              // base
              'ring-error-base',
              // focus
              'focus:border-error focus:ring-border-error/20 dark:focus:ring-border-error/40',
            ],
            disabled && ['bg-subtle ring-transparent'],
            // aria-invalid
            'aria-invalid:ring-border-error/20 dark:aria-invalid:ring-border-error/40 aria-invalid:border-error',
          ],
          !disabled && [
            // placeholder
            'placeholder:text-fg-muted placeholder:select-none placeholder:transition placeholder:duration-200 placeholder:ease-out',
            // hover placeholder
            'group-hover/textarea:placeholder:text-fg-subtle',
            // focus
            'focus:outline-hidden',
            // focus placeholder
            'focus:placeholder:text-fg-subtle',
          ],
          disabled && [
            // disabled: no text cursor either, so a click doesn't look like the value can still be edited
            'text-fg-disabled placeholder:text-fg-disabled caret-transparent',
          ],
        ],
        className
      )}
      ref={forwardedRef}
      disabled={disabled}
      {...rest}
    />
  );
});
Textarea.displayName = TEXTAREA_NAME;

function ResizeHandle() {
  return (
    <div className="pointer-events-none size-3 cursor-s-resize">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M9.11111 2L2 9.11111M10 6.44444L6.44444 10" className="stroke-fg-muted" />
      </svg>
    </div>
  );
}

ResizeHandle.displayName = TEXTAREA_RESIZE_HANDLE_NAME;

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> &
  (
    | {
        simple: true;
        children?: never;
        containerClassName?: never;
        hasError?: boolean;
        showCounter?: boolean | React.ReactNode;
        resize?: boolean;
      }
    | {
        simple?: false;
        children?: React.ReactNode;
        containerClassName?: string;
        hasError?: boolean;
        showCounter?: boolean | React.ReactNode;
        resize?: boolean;
      }
  );

const TextareaRoot = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    { containerClassName, children, hasError, showCounter, maxLength, simple, resize = true, ...rest },
    forwardedRef
  ) => {
    if (simple) {
      return <Textarea ref={forwardedRef} simple hasError={hasError} {...rest} />;
    }

    return (
      <div
        className={cn(
          [
            // base
            'group/textarea bg-base shadow-regular-xs relative flex w-full flex-col rounded-md pb-2.5',
            'ring-border-base ring-1 ring-inset',
            'transition duration-200 ease-out',
            // hover
            'hover:not-focus-within:bg-subtle',
            // disabled
            'has-[[disabled]]:bg-subtle has-[[disabled]]:pointer-events-none has-[[disabled]]:ring-transparent',
            // aria-invalid
            'aria-invalid:ring-border-error/20 dark:aria-invalid:ring-border-error/40 aria-invalid:border-error',
          ],
          !hasError && [
            // focus
            'focus-within:border-base focus-within:ring-border-base/50 focus-within:ring-[3px]',
          ],
          hasError && [
            // base
            'ring-error-base',
            // focus
            'focus-within:border-error focus-within:ring-border-error/20 dark:focus-within:ring-border-error/40',
          ],
          containerClassName
        )}
      >
        <div className="grid">
          <div className="pointer-events-none relative z-10 flex flex-col gap-2 [grid-area:1/1]">
            <Textarea ref={forwardedRef} hasError={hasError} maxLength={maxLength} {...rest} />
            <div className="pointer-events-none flex items-center justify-end gap-1.5 pl-3 pr-2.5">
              {showCounter && <CharCounter current={(rest.value as string)?.length ?? 0} max={maxLength} />}
              {resize && <ResizeHandle />}
            </div>
          </div>
          {resize && <div className="min-h-full resize-y overflow-hidden opacity-0 [grid-area:1/1]" />}
        </div>
      </div>
    );
  }
);
TextareaRoot.displayName = TEXTAREA_ROOT_NAME;

function CharCounter({
  current,
  max,
  className,
}: {
  current?: number;
  max?: number;
} & React.HTMLAttributes<HTMLSpanElement>) {
  if (current === undefined || max === undefined) return null;

  const isError = current > max;

  return (
    <span
      className={cn(
        'text-label-2xsmall-plus text-fg-muted',
        // disabled
        'group-has-[[disabled]]/textarea:text-fg-disabled',
        {
          'text-error-base': isError,
        },
        className
      )}
    >
      {current}/{max}
    </span>
  );
}

CharCounter.displayName = TEXTAREA_COUNTER_NAME;

export { TextareaRoot as Textarea };
