import type { ReactNode } from 'react';
import { tv, type VariantProps } from '@/utils/tv';

/**
 * Two solid buttons joined into one. The second hides its left edge and draws a soft divider there instead. Focus rings
 * the whole group, and the focused half takes its pressed colour.
 */
const buttonGroupVariants = tv({
  base: [
    'flex w-fit rounded-6 has-[>button:focus-visible]:shadow-button-focus [&>button:focus-visible]:z-auto',
    '[&>button:first-child]:rounded-r-none',
    '[&>button+button]:rounded-l-none [&>button+button]:[clip-path:inset(-4px_-4px_-4px_0)]',
    '[&>button+button]:before:absolute [&>button+button]:before:inset-y-0 [&>button+button]:before:left-0 [&>button+button]:before:w-px',
    '[&>button+button]:after:absolute [&>button+button]:after:inset-y-0 [&>button+button]:after:left-px [&>button+button]:after:w-px',
    '[&>button+button]:after:bg-gradient-to-b [&>button+button]:after:from-white-alpha-10 [&>button+button]:after:to-transparent',
  ],
  variants: {
    variant: {
      primary: [
        '[&>button+button]:before:bg-primary-darker',
        '[&>button:focus-visible]:bg-primary-dark [&>button:focus-visible]:shadow-button-primary',
      ],
      secondary: [
        '[&>button+button]:before:bg-neutral-950',
        '[&>button:focus-visible]:bg-neutral-600 [&>button:focus-visible]:shadow-button-inverted',
      ],
    },
  },
});

type ButtonGroupProps = Required<VariantProps<typeof buttonGroupVariants>> & { children: ReactNode };

export function ButtonGroup({ variant, children }: ButtonGroupProps) {
  return <div className={buttonGroupVariants({ variant })}>{children}</div>;
}
