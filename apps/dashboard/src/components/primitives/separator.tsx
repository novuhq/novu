import { tv, type VariantProps } from '@/utils/tv';

const SEPARATOR_ROOT_NAME = 'SeparatorRoot';

const separatorVariants = tv({
  base: 'relative flex w-full items-center',
  variants: {
    variant: {
      line: 'h-0 before:absolute before:left-0 before:top-1/2 before:h-px before:w-full before:-translate-y-1/2 before:bg-border-base',
      'line-spacing': [
        // base
        'h-1',
        // before
        'before:absolute before:left-0 before:top-1/2 before:h-px before:w-full before:-translate-y-1/2 before:bg-border-base',
      ],
      'line-text': [
        // base
        'gap-2.5',
        'text-label-2xsmall-plus text-fg-muted',
        // before
        'before:h-px before:w-full before:flex-1 before:bg-border-base',
        // after
        'after:h-px after:w-full after:flex-1 after:bg-border-base',
      ],
      content: [
        // base
        'gap-2.5',
        // before
        'before:h-px before:w-full before:flex-1 before:bg-border-base',
        // after
        'after:h-px after:w-full after:flex-1 after:bg-border-base',
      ],
      text: [
        // base
        'px-2 py-1',
        'text-label-2xsmall-plus text-fg-muted',
      ],
      'solid-text': [
        // base
        'bg-subtle px-3 py-1.5 uppercase',
        'text-label-2xsmall-plus text-fg-muted',
      ],
    },
  },
  defaultVariants: {
    variant: 'line',
  },
});

function Separator({
  className,
  variant,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof separatorVariants>) {
  return <div role="separator" className={separatorVariants({ variant, class: className })} {...rest} />;
}

Separator.displayName = SEPARATOR_ROOT_NAME;

export { Separator };
