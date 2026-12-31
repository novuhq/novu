import { cva } from 'class-variance-authority';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import { cn } from '@/utils/ui';

const linkVariants = cva(
  `flex items-center gap-2 text-label-medium-plus py-1.5 px-2 rounded-lg focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring cursor-pointer`,
  {
    variants: {
      variant: {
        default: 'text-fg-subtle/95 transition ease-out duration-300 hover:bg-base-hover',
        selected: 'text-fg-base bg-neutral-alpha-100 transition ease-out duration-300 hover:bg-base-hover',
        disabled: 'text-fg-disabled cursor-help',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

interface NavLinkProps {
  to?: string;
  matchPaths?: string[];
  isExternal?: boolean;
  className?: string;
  children: React.ReactNode;
  isExact?: boolean;
}

export function NavigationLink({ to, matchPaths, isExternal, className, children, isExact = false }: NavLinkProps) {
  const { pathname } = useLocation();
  const isSelected =
    pathname === to ||
    (to && pathname.startsWith(to) && !isExact) ||
    matchPaths?.some((path) => pathname.startsWith(path));
  const variant = isSelected ? 'selected' : 'default';
  const classNames = cn(linkVariants({ variant, className }));

  if (!to) {
    return <span className={classNames}>{children}</span>;
  }

  if (isExternal) {
    return (
      <a
        href={to}
        className={classNames}
        target={to.startsWith('https') ? '_blank' : '_self'}
        rel="noreferrer noopener"
      >
        {children}
      </a>
    );
  }

  return (
    <RouterLink to={to ?? '/'} className={classNames} aria-current={isSelected ? 'page' : undefined}>
      {children}
    </RouterLink>
  );
}
