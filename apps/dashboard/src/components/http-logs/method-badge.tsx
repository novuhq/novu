import { cn } from '@/utils/ui';

type MethodBadgeProps = {
  method: string;
  className?: string;
};

export function MethodBadge({ method, className }: MethodBadgeProps) {
  return (
    <span className={cn('text-label-xsmall-plus text-fg-muted font-code inline-flex items-center', className)}>
      {method}
    </span>
  );
}
