import { Slot, Slottable } from '@radix-ui/react-slot';
import * as React from 'react';
import { IconType } from 'react-icons';
import { RiArrowRightSLine, RiLoader4Line } from 'react-icons/ri';

import type { PolymorphicComponentProps } from '@/utils/polymorphic';
import { recursiveCloneChildren } from '@/utils/recursive-clone-children';
import { tv, type VariantProps } from '@/utils/tv';
import { cn } from '@/utils/ui';

const BUTTON_ROOT_NAME = 'ButtonRoot';
const BUTTON_ICON_NAME = 'ButtonIcon';

const GHOST_ROOT = [
  'bg-transparent focus-visible:bg-base focus-visible:shadow-button-neutral-focus',
  '[&:disabled:not(.loading)]:bg-transparent [&:disabled:not(.loading)]:shadow-none',
];

/**
 * The Button from the Novu 1000 Figma library. Its edge is part of the shadow, outside the box: a parent that clips
 * needs 1px of room. Figma has no flat solid button: `filled` looks the same as `gradient`.
 */
export const buttonVariants = tv({
  slots: {
    root: [
      // base
      'group select-none relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-6 outline-hidden cursor-pointer disabled:cursor-default',
      'transition duration-200 ease-out',
      // focus
      'focus:outline-hidden focus-visible:z-10',
      // disabled
      'disabled:pointer-events-none [&:disabled:not(.loading)]:bg-disabled [&:disabled:not(.loading)]:bg-none [&:disabled:not(.loading)]:text-neutral-400 [&:disabled:not(.loading)]:shadow-button-disabled [&:disabled:not(.loading)]:ring-transparent',
    ],
    icon: [
      // base
      'flex size-[15px] shrink-0 items-center justify-center transition-transform duration-200',
      'group-disabled:text-current',
      'group-hover:[&.arrow-right-hover-animation]:translate-x-0.5',
    ],
  },
  variants: {
    variant: {
      primary: {},
      secondary: {},
      error: {},
    },
    mode: {
      filled: {
        root: 'bg-gradient-to-b from-white-alpha-16 to-transparent text-fg-on-color',
      },
      gradient: {
        root: 'bg-gradient-to-b from-white-alpha-16 to-transparent text-fg-on-color',
      },
      outline: {
        root: 'bg-base shadow-button-neutral focus-visible:shadow-button-neutral-focus',
      },
      lighter: {
        root: 'focus-visible:shadow-button-neutral-focus',
      },
      ghost: {
        root: GHOST_ROOT,
      },
      'ghost-subtle': {
        root: GHOST_ROOT,
      },
      'ghost-muted': {
        root: GHOST_ROOT,
      },
    },
    size: {
      md: {
        root: 'h-10 px-4 text-label-medium-plus',
      },
      sm: {
        root: 'h-9 px-3 text-label-medium-plus',
      },
      xs: {
        root: 'h-8 px-2.5 text-label-small-plus',
      },
      '2xs': {
        root: 'h-7 px-2 text-label-small-plus',
      },
    },
  },
  compoundVariants: [
    // #region variant=primary
    {
      variant: 'primary',
      mode: ['filled', 'gradient'],
      class: {
        root: 'bg-primary-base shadow-button-primary hover:bg-primary-darker focus-visible:shadow-button-primary-focus active:bg-primary-dark',
      },
    },
    {
      variant: 'primary',
      mode: 'outline',
      class: {
        root: 'text-primary-darker ring-1 ring-inset ring-primary-base hover:bg-brand-subtle active:bg-brand-subtle-hover',
      },
    },
    {
      variant: 'primary',
      mode: 'lighter',
      class: {
        root: 'bg-brand-subtle text-primary-darker hover:bg-brand-subtle-hover',
      },
    },
    {
      variant: 'primary',
      mode: ['ghost', 'ghost-subtle', 'ghost-muted'],
      class: {
        root: 'text-primary-darker hover:bg-brand-subtle active:bg-brand-subtle-hover',
      },
    },
    // #endregion

    // #region variant=secondary
    {
      variant: 'secondary',
      mode: ['filled', 'gradient'],
      class: {
        root: 'bg-neutral-800 shadow-button-inverted hover:bg-neutral-700 focus-visible:shadow-button-inverted-focus active:bg-neutral-600',
      },
    },
    {
      variant: 'secondary',
      mode: 'outline',
      class: {
        root: 'text-fg-base hover:bg-base-hover active:bg-base-pressed',
        icon: 'text-fg-subtle',
      },
    },
    {
      variant: 'secondary',
      mode: 'lighter',
      class: {
        root: 'bg-subtle text-fg-base hover:bg-subtle-hover active:bg-subtle-pressed',
        icon: 'text-fg-subtle',
      },
    },
    {
      variant: 'secondary',
      mode: ['ghost', 'ghost-subtle', 'ghost-muted'],
      class: {
        root: 'hover:bg-neutral-950/6 active:bg-neutral-950/10',
      },
    },
    {
      variant: 'secondary',
      mode: 'ghost',
      class: {
        root: 'text-fg-base',
        icon: 'text-fg-subtle',
      },
    },
    {
      variant: 'secondary',
      mode: 'ghost-subtle',
      class: {
        root: 'text-fg-subtle',
      },
    },
    {
      variant: 'secondary',
      mode: 'ghost-muted',
      class: {
        root: 'text-fg-muted',
      },
    },
    // #endregion

    // #region variant=error
    {
      variant: 'error',
      mode: ['filled', 'gradient'],
      class: {
        root: 'bg-error-base shadow-button-danger hover:bg-red-700 focus-visible:shadow-button-danger-focus active:bg-red-800',
      },
    },
    {
      variant: 'error',
      mode: 'outline',
      class: {
        root: 'text-fg-error ring-1 ring-inset ring-error-base hover:bg-red-alpha-10 active:bg-red-alpha-16',
      },
    },
    {
      variant: 'error',
      mode: 'lighter',
      class: {
        root: 'bg-red-alpha-10 text-fg-error hover:bg-red-alpha-16',
      },
    },
    {
      variant: 'error',
      mode: ['ghost', 'ghost-subtle', 'ghost-muted'],
      class: {
        root: 'text-fg-error hover:bg-red-alpha-10 active:bg-red-alpha-16',
      },
    },
    // #endregion
  ],
  defaultVariants: {
    variant: 'primary',
    mode: 'filled',
    size: 'xs',
  },
});

type ButtonSharedProps = VariantProps<typeof buttonVariants>;

export type ButtonRootProps = VariantProps<typeof buttonVariants> &
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    asChild?: boolean;
    isLoading?: boolean;
  };

const ButtonRoot = React.forwardRef<HTMLButtonElement, ButtonRootProps>(
  ({ children, variant, mode, size, asChild, isLoading, className, disabled, ...rest }, forwardedRef) => {
    const uniqueId = React.useId();
    const Component = asChild ? Slot : 'button';
    const { root } = buttonVariants({ variant, mode, size });

    const sharedProps: ButtonSharedProps = {
      variant,
      mode,
      size,
    };

    const extendedChildren = recursiveCloneChildren(
      children as React.ReactElement[],
      sharedProps,
      [BUTTON_ICON_NAME],
      uniqueId,
      asChild
    );

    return (
      <Component
        ref={forwardedRef}
        className={root({
          class: cn('flex', className, isLoading && ['animate-pulse-subtle duration-2000', 'loading']),
        })}
        type="button"
        disabled={disabled || isLoading}
        {...rest}
      >
        {extendedChildren}
        {isLoading && (
          <div className="animate-in zoom-in-50 fade-in absolute inset-0 flex w-full items-center justify-center rounded-[inherit] text-current backdrop-blur-sm duration-300">
            <RiLoader4Line className="size-4 animate-spin" />
          </div>
        )}
      </Component>
    );
  }
);
ButtonRoot.displayName = BUTTON_ROOT_NAME;

export type ButtonProps = React.ComponentPropsWithoutRef<typeof ButtonRoot> & {
  leadingIcon?: IconType;
  trailingIcon?: IconType;
  asChild?: boolean;
};

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ leadingIcon: LeadingIcon, trailingIcon: TrailingIcon, children, asChild, ...rest }, ref) => {
    const isArrowRight = TrailingIcon === RiArrowRightSLine;

    return (
      <ButtonRoot ref={ref} asChild={asChild} {...rest}>
        {LeadingIcon && <ButtonIcon as={LeadingIcon} />}
        <Slottable>{children}</Slottable>
        {TrailingIcon && (
          <ButtonIcon className={isArrowRight ? 'arrow-right-hover-animation' : undefined} as={TrailingIcon} />
        )}
      </ButtonRoot>
    );
  }
);

Button.displayName = 'Button';

function ButtonIcon<T extends React.ElementType>({
  variant,
  mode,
  size,
  as,
  className,
  ...rest
}: PolymorphicComponentProps<T, ButtonSharedProps>) {
  const Component = as || 'div';
  const { icon } = buttonVariants({ mode, variant, size });

  return <Component className={icon({ class: className })} {...rest} />;
}

ButtonIcon.displayName = BUTTON_ICON_NAME;

export { Button, ButtonIcon, ButtonRoot };
