import type { CopilotStepEventData, CopilotWorkflowStepChange } from '@novu/shared';
import { type ReactNode, useState } from 'react';
import {
  RiArrowDownSFill,
  RiArrowDownSLine,
  RiArrowRightSFill,
  RiArrowRightSLine,
  RiCheckLine,
  RiCloseLine,
  RiLoader4Line,
} from 'react-icons/ri';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { cn } from '@/utils/ui';
import { CopilotChangeRow } from './copilot-change-row';
import { getThoughtSeconds } from './copilot-steps';

type ChecklistItem =
  | { kind: 'step'; key: string; step: CopilotStepEventData }
  | { kind: 'change'; key: string; change: CopilotWorkflowStepChange }
  | { kind: 'active'; key: string; label: string };

function buildItems(steps: readonly CopilotStepEventData[], activeLabel: string | undefined): ChecklistItem[] {
  const items = steps.flatMap((step): ChecklistItem[] => [
    { kind: 'step', key: step.id, step },
    ...(step.change ? [{ kind: 'change' as const, key: `${step.id}:change`, change: step.change }] : []),
  ]);

  return activeLabel === undefined ? items : [...items, { kind: 'active', key: 'active', label: activeLabel }];
}

/** The 16px column on the left: a step's status dot, and the line that runs down to the next row. */
function Rail({ dot, hasLine }: { dot?: ReactNode; hasLine: boolean }) {
  return (
    <span aria-hidden className="flex w-4 shrink-0 flex-col items-center gap-px self-stretch pt-0.5">
      {dot && <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-subtle">{dot}</span>}
      <span className={cn('w-px flex-1 bg-border-base', !hasLine && 'invisible')} />
    </span>
  );
}

function StepRow({ step, hasLine }: { step: CopilotStepEventData; hasLine: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const Chevron = isOpen ? RiArrowDownSLine : RiArrowRightSLine;
  const dot = step.isError ? (
    <RiCloseLine className="size-2.5 text-error-base" />
  ) : (
    <RiCheckLine className="size-2.5 text-fg-muted" />
  );
  const label = (
    <span className="min-w-0 truncate text-label-xsmall-plus text-fg-muted group-hover:text-fg-subtle">
      {step.label}
    </span>
  );

  return (
    <li className="flex gap-2">
      <Rail dot={dot} hasLine={hasLine} />
      <div className="flex min-w-0 flex-1 flex-col gap-1 pb-2 pt-0.5">
        {step.detail ? (
          <button
            type="button"
            onClick={() => setIsOpen((value) => !value)}
            aria-expanded={isOpen}
            className="group flex w-fit min-w-0 max-w-full items-center gap-1 text-left"
          >
            {label}
            <Chevron className="size-3.5 shrink-0 text-fg-muted" />
          </button>
        ) : (
          label
        )}
        {isOpen && step.detail && <p className="whitespace-pre-wrap text-xs leading-4 text-fg-muted">{step.detail}</p>}
      </div>
    </li>
  );
}

function ChecklistRow({ item, hasLine }: { item: ChecklistItem; hasLine: boolean }) {
  switch (item.kind) {
    case 'step':
      return <StepRow step={item.step} hasLine={hasLine} />;
    case 'change':
      return (
        <li className="flex gap-2 pb-2">
          <Rail hasLine={hasLine} />
          <div className="min-w-0 flex-1">
            <CopilotChangeRow change={item.change} variant="standalone" />
          </div>
        </li>
      );
    case 'active':
      return (
        <li className="flex gap-2">
          <Rail dot={<RiLoader4Line className="size-2.5 animate-spin text-fg-subtle" />} hasLine={false} />
          {/* A flex column, as in a step row: the inline-block label would otherwise sit on the thread's 24px line,
              below the spinner. */}
          <div className="flex min-w-0 flex-1 flex-col items-start pb-2 pt-0.5">
            <Shimmer key={item.label} as="span" className="text-label-xsmall-plus">
              {item.label}
            </Shimmer>
          </div>
        </li>
      );
    default: {
      const unhandled: never = item;

      return unhandled;
    }
  }
}

function Checklist({ items }: { items: ChecklistItem[] }) {
  return (
    <ul className="flex flex-col">
      {items.map((item, index) => (
        <ChecklistRow key={item.key} item={item} hasLine={index < items.length - 1} />
      ))}
    </ul>
  );
}

/**
 * What a turn did, from the `copilot.step` events of its replies: open while the Copilot works on the turn (`isWorking`),
 * with the step it is on (`activeLabel`) last while there is one, then folded into "Thought for Xs" once the turn is
 * done. The reply streaming in does not fold it: the turn can still call tools after it. `leadingStep` is one the
 * dashboard adds itself (Copilot enabled for the turn): it comes first and stays in sight when the rest folds.
 */
export function CopilotTurnSteps({
  steps,
  isWorking,
  activeLabel,
  leadingStep,
}: {
  steps: readonly CopilotStepEventData[];
  isWorking: boolean;
  activeLabel?: string;
  leadingStep?: CopilotStepEventData;
}) {
  const [isOpen, setIsOpen] = useState(false);

  if (isWorking) {
    const items = buildItems(leadingStep ? [leadingStep, ...steps] : steps, activeLabel);
    if (items.length === 0) return null;

    return (
      <output aria-label="Copilot progress" className="flex flex-col">
        <Checklist items={items} />
      </output>
    );
  }

  const leading = leadingStep && <Checklist items={buildItems([leadingStep], undefined)} />;

  if (steps.length === 0) return leading ?? null;

  const seconds = getThoughtSeconds(steps);
  const Triangle = isOpen ? RiArrowDownSFill : RiArrowRightSFill;

  return (
    <div className="flex flex-col">
      {leading}
      <button
        type="button"
        onClick={() => setIsOpen((value) => !value)}
        aria-expanded={isOpen}
        className="flex w-fit items-center gap-1.5 pb-2 text-label-xsmall-plus text-fg-base hover:text-fg-subtle"
      >
        <Triangle className="size-[15px] text-fg-muted" />
        {`Thought for ${seconds}s`}
      </button>
      {isOpen && <Checklist items={buildItems(steps, undefined)} />}
    </div>
  );
}
