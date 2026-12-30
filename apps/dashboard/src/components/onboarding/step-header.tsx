import { RiArrowLeftSLine } from 'react-icons/ri';
import { cn } from '@/utils/ui';

type OnboardingStepHeaderProps = {
  current: number;
  /** Path-specific total — agents is 3 steps, inbox fork is 2. */
  total: number;
  /** Omit where there is no previous step to return to — the arrow then renders inert. */
  onBack?: () => void;
  className?: string;
};

export function OnboardingStepHeader({ current, total, onBack, className }: OnboardingStepHeaderProps) {
  return (
    <button
      type="button"
      onClick={onBack}
      disabled={!onBack}
      className={cn('mb-5 flex cursor-pointer items-center gap-0.5 disabled:cursor-default', className)}
    >
      <RiArrowLeftSLine className="text-fg-subtle size-4" />
      <span className="text-fg-subtle text-xs">
        {current}/{total}
      </span>
    </button>
  );
}
