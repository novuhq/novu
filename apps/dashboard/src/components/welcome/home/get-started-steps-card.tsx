import { RiArrowRightSLine, RiBookMarkedLine } from 'react-icons/ri';
import { cn } from '@/utils/ui';
import { Button } from '../../primitives/button';
import { CopyPromptLink } from './copy-prompt-link';
import { countCompletedSteps, type GetStartedStep, type GetStartedStepId } from './get-started-steps';
import { StepIndicator } from './setup-steps-card';

type StepRowProps = {
  step: GetStartedStep;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  isLoading: boolean;
  onAction: (stepId: GetStartedStepId) => void;
  onPromptCopied: (stepId: string) => void;
};

function StepRow({ step, index, isFirst, isLast, isLoading, onAction, onPromptCopied }: StepRowProps) {
  const isCompleted = step.status === 'completed';
  const hasActions = !isCompleted && Boolean(step.actionLabel || step.prompt);

  return (
    <li className="flex items-stretch gap-4">
      <div className="flex w-5 shrink-0 flex-col items-center self-stretch">
        <div className={cn('h-2 w-px', isFirst ? 'bg-transparent' : 'bg-border-base')} />
        <StepIndicator status={step.status} index={index} />
        <div className={cn('w-px flex-1', isLast ? 'bg-transparent' : 'bg-border-base')} />
      </div>

      <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2.5">
        <div className="flex min-w-[220px] max-w-[480px] flex-1 flex-col">
          <h3 className={cn('text-label-medium-plus leading-5', isCompleted ? 'text-fg-muted' : 'text-fg-base')}>
            {step.title}
            {isCompleted ? <span className="sr-only"> (done)</span> : null}
          </h3>
          {isCompleted ? null : (
            <p className="text-fg-muted text-paragraph-xsmall mt-1 leading-4">{step.description}</p>
          )}
        </div>

        {hasActions ? (
          <div className="flex shrink-0 flex-col items-start gap-2 pt-0.5">
            {step.actionLabel ? (
              <Button
                variant="secondary"
                mode="outline"
                size="2xs"
                trailingIcon={RiArrowRightSLine}
                disabled={isLoading}
                onClick={() => onAction(step.id)}
              >
                {step.actionLabel}
              </Button>
            ) : null}
            {step.prompt ? <CopyPromptLink prompt={step.prompt} onCopied={() => onPromptCopied(step.id)} /> : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

type GetStartedStepsCardProps = {
  steps: GetStartedStep[];
  isLoading: boolean;
  onAction: (stepId: GetStartedStepId) => void;
  onPromptCopied: (stepId: string) => void;
  onLearnMore: () => void;
};

export function GetStartedStepsCard({
  steps,
  isLoading,
  onAction,
  onPromptCopied,
  onLearnMore,
}: GetStartedStepsCardProps) {
  return (
    <div className="bg-subtle flex flex-col rounded-[10px] p-1">
      <div className="flex items-center justify-between px-2 py-1.5">
        <span className="text-fg-muted text-code-label-xsmall-plus font-code uppercase leading-4 tracking-wider">
          Set things up
        </span>
        {isLoading ? null : (
          <span className="text-fg-muted text-paragraph-xsmall">
            {countCompletedSteps(steps)} of {steps.length}
          </span>
        )}
      </div>

      <div className="bg-base rounded-md p-5 shadow-[0px_0px_0px_1px_rgba(24,24,27,0.04),0px_1px_2px_0px_rgba(24,24,27,0.06),0px_0px_2px_0px_rgba(0,0,0,0.08)]">
        <ol className="flex flex-col">
          {steps.map((step, index) => (
            <StepRow
              key={step.id}
              step={step}
              index={index + 1}
              isFirst={index === 0}
              isLast={index === steps.length - 1}
              isLoading={isLoading}
              onAction={onAction}
              onPromptCopied={onPromptCopied}
            />
          ))}
        </ol>

        <div className="mt-3 flex items-center gap-2">
          <RiBookMarkedLine className="text-fg-subtle size-3.5 shrink-0" aria-hidden />
          <button
            type="button"
            onClick={onLearnMore}
            className="text-fg-subtle hover:text-fg-base text-paragraph-xsmall cursor-pointer underline underline-offset-2 transition-colors"
          >
            Learn more in docs
          </button>
        </div>
      </div>
    </div>
  );
}
