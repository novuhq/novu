// AlignUI Tag v0.0.0

import { Slot } from '@radix-ui/react-slot';
import * as React from 'react';
import { RiCloseFill } from 'react-icons/ri';
import { PolymorphicComponentProps } from '@/utils/polymorphic';
import { recursiveCloneChildren } from '@/utils/recursive-clone-children';
import { tv, type VariantProps } from '@/utils/tv';

const TAG_ROOT_NAME = 'TagRoot';
const TAG_ICON_NAME = 'TagIcon';
const TAG_DISMISS_BUTTON_NAME = 'TagDismissButton';
const TAG_DISMISS_ICON_NAME = 'TagDismissIcon';

export const tagVariants = tv({
  slots: {
    root: [
      'group/tag inline-flex h-6 items-center gap-2 rounded-md px-2 text-label-xsmall-plus text-fg-subtle',
      'transition duration-200 ease-out',
      'ring-1 ring-inset',
    ],
    icon: [
      // base
      '-mx-1 size-4 shrink-0 text-fg-muted transition duration-200 ease-out',
      // hover
      'group-hover/tag:text-fg-subtle',
    ],
    dismissButton: [
      // base
      'group/dismiss-button -ml-1.5 -mr-1 size-4 shrink-0',
      // focus
      'focus:outline-hidden',
    ],
    dismissIcon: 'size-4 text-fg-muted transition duration-200 ease-out',
  },
  variants: {
    variant: {
      stroke: {
        root: [
          // base
          'bg-bg-white-0 ring-border-base',
          // hover
          'hover:bg-subtle',
          // focus-within
          'focus-within:bg-subtle focus-within:ring-transparent',
        ],
        dismissIcon: [
          // hover
          'group-hover/dismiss-button:text-fg-subtle',
          // focus
          'group-focus/dismiss-button:text-fg-subtle',
        ],
      },
      gray: {
        root: [
          // base
          'bg-bg-weak-50 ring-transparent',
          // hover
          'hover:bg-bg-white-0 hover:ring-border-base',
        ],
      },
    },
    disabled: {
      true: {
        root: 'pointer-events-none bg-subtle text-fg-disabled ring-transparent',
        icon: 'text-fg-disabled [&:not(.remixicon)]:opacity-[.48]',
        dismissIcon: 'text-fg-disabled',
      },
    },
  },
  defaultVariants: {
    variant: 'stroke',
  },
});

type TagSharedProps = VariantProps<typeof tagVariants>;

type TagRootProps = VariantProps<typeof tagVariants> &
  React.HTMLAttributes<HTMLDivElement> & {
    asChild?: boolean;
  };

const TagRoot = React.forwardRef<HTMLDivElement, TagRootProps>(
  ({ asChild, children, variant, disabled, className, ...rest }, forwardedRef) => {
    const uniqueId = React.useId();
    const Component = asChild ? Slot : 'div';
    const { root } = tagVariants({ variant, disabled });

    const sharedProps: TagSharedProps = {
      variant,
      disabled,
    };

    const extendedChildren = recursiveCloneChildren(
      children as React.ReactElement[],
      sharedProps,
      [TAG_ICON_NAME, TAG_DISMISS_BUTTON_NAME, TAG_DISMISS_ICON_NAME],
      uniqueId,
      asChild
    );

    return (
      <Component ref={forwardedRef} className={root({ class: className })} aria-disabled={disabled} {...rest}>
        {extendedChildren}
      </Component>
    );
  }
);
TagRoot.displayName = TAG_ROOT_NAME;

function TagIcon<T extends React.ElementType>({
  className,
  variant,
  disabled,
  as,
  ...rest
}: PolymorphicComponentProps<T, TagSharedProps>) {
  const Component = as || 'div';
  const { icon } = tagVariants({ variant, disabled });

  return <Component className={icon({ class: className })} {...rest} />;
}

TagIcon.displayName = TAG_ICON_NAME;

type TagDismissButtonProps = TagSharedProps &
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    asChild?: boolean;
  };

const TagDismissButton = React.forwardRef<HTMLButtonElement, TagDismissButtonProps>(
  ({ asChild, children, className, variant, disabled, ...rest }, forwardedRef) => {
    const Component = asChild ? Slot : 'button';
    const { dismissButton } = tagVariants({ variant, disabled });

    return (
      <Component ref={forwardedRef} className={dismissButton({ class: className })} {...rest}>
        {children ?? <TagDismissIcon variant={variant} disabled={disabled} as={RiCloseFill} />}
      </Component>
    );
  }
);
TagDismissButton.displayName = TAG_DISMISS_BUTTON_NAME;

function TagDismissIcon<T extends React.ElementType>({
  className,
  variant,
  disabled,
  as,
  ...rest
}: PolymorphicComponentProps<T, TagSharedProps>) {
  const Component = as || 'div';
  const { dismissIcon } = tagVariants({ variant, disabled });

  return <Component className={dismissIcon({ class: className })} {...rest} />;
}

TagDismissIcon.displayName = TAG_DISMISS_ICON_NAME;

type TagProps = {
  children: React.ReactNode;
  icon?: React.ReactElement;
  onDismiss?: React.MouseEventHandler<HTMLButtonElement>;
  asChild?: boolean;
  className?: string;
  dismissTestId?: string;
} & Pick<VariantProps<typeof tagVariants>, 'variant' | 'disabled'>;

const Tag = React.forwardRef<HTMLDivElement, TagProps>(
  ({ children, icon, onDismiss, asChild, variant, disabled, className, dismissTestId, ...rest }, ref) => {
    return (
      <TagRoot ref={ref} asChild={asChild} variant={variant} disabled={disabled} className={className} {...rest}>
        {icon && (
          <TagIcon
            as={icon.type as React.ElementType | undefined}
            {...(icon.props as React.HTMLAttributes<HTMLElement>)}
          />
        )}
        {children}
        {onDismiss && <TagDismissButton onClick={onDismiss} disabled={disabled} data-testid={dismissTestId} />}
      </TagRoot>
    );
  }
);
Tag.displayName = 'Tag';

export { TagDismissButton as DismissButton, TagDismissIcon as DismissIcon, TagIcon as Icon, TagRoot as Root, Tag };
