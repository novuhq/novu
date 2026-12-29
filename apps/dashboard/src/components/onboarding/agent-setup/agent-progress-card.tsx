import { AgentSetupStepEnum, StepTypeEnum } from '@novu/shared';
import { type ReactNode, useState } from 'react';
import { STEP_TYPE_TO_ICON } from '@/components/icons/utils';
import type { AgentSetupWorkflowPreview } from '@/hooks/use-agent-setup-progress';
import type { SetupPromptUse } from '@/hooks/use-save-agent-setup-path';
import { STEP_TYPE_LABELS } from '@/utils/constants';
import { cn } from '@/utils/ui';
import type { AgentProgressRow, AgentProgressRowStatus } from './agent-progress';
import { CopyPromptButton, DocsLink, OpenInAgentButton } from './agent-prompt-card';

const ASSETS = '/images/onboarding/agent-setup';
const FOCUS_RING = 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#18181b]';

const CHANNEL_STEP_TYPES: readonly StepTypeEnum[] = [
  StepTypeEnum.IN_APP,
  StepTypeEnum.EMAIL,
  StepTypeEnum.SMS,
  StepTypeEnum.PUSH,
  StepTypeEnum.CHAT,
];

const TINTED_CHANNEL_ICONS: Partial<Record<StepTypeEnum, string>> = {
  [StepTypeEnum.IN_APP]: 'channel-in-app-tinted.svg',
  [StepTypeEnum.EMAIL]: 'channel-email-tinted.svg',
};

function RowStatus({ status }: { status: AgentProgressRowStatus }) {
  if (status === 'current') {
    return (
      <img
        src={`${ASSETS}/loader-fill.svg`}
        alt="In progress"
        className="size-4 shrink-0 animate-spin [animation-duration:3s] motion-reduce:animate-none"
      />
    );
  }

  if (status === 'stalled') {
    return <img src={`${ASSETS}/pause.svg`} alt="Paused" className="size-4 shrink-0" />;
  }

  return (
    <span
      role="img"
      aria-label={status === 'completed' ? 'Done' : 'Not started'}
      className="relative flex size-4 shrink-0 items-center justify-center rounded-full bg-[#f4f5f6] shadow-[0_0_0_0.8px_white,0_0_0_1.6px_#e1e4ea]"
    >
      {status === 'completed' ? (
        <span className="flex size-[14.4px] items-center justify-center rounded-full border-[0.8px] border-[#5ec269] bg-[#77db89] shadow-[inset_0_-2.4px_0_0_#64ce6e]">
          <img src={`${ASSETS}/check.svg`} alt="" className="block h-[5.3px] w-[4.8px] max-w-none" />
        </span>
      ) : null}
    </span>
  );
}

function ChannelIcon({ type }: { type: StepTypeEnum }) {
  const tinted = TINTED_CHANNEL_ICONS[type];
  const label = STEP_TYPE_LABELS[type];

  if (tinted) {
    return <img src={`${ASSETS}/${tinted}`} alt={label} title={label} className="size-[19px] max-w-none" />;
  }

  const Icon = STEP_TYPE_TO_ICON[type];

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="flex size-[19px] items-center justify-center rounded-[5px] border-[1.5px] border-white bg-[#f4f5f6] text-[#52525b]"
    >
      <Icon className="size-2.5" />
    </span>
  );
}

// A setup finds a handful of events and creates as many workflows. A row with many more shows the first ones and a
// count, so the open rows stay short.
const MAX_LISTED_ITEMS = 5;

function WorkflowList({ workflows }: { workflows: AgentSetupWorkflowPreview[] }) {
  return (
    <DetailList total={workflows.length}>
      {workflows.slice(0, MAX_LISTED_ITEMS).map((workflow) => {
        const channels = CHANNEL_STEP_TYPES.filter((type) => workflow.stepTypes.includes(type));

        return (
          <li key={workflow.workflowId} className="flex w-full items-center gap-2 py-1">
            <span className="font-code min-w-0 flex-1 truncate text-xs leading-4 text-[#52525b]">
              {workflow.workflowId}
            </span>
            {/* The icons overlap their white borders by 1px, as in the design. */}
            <span className="flex h-4 shrink-0 items-center -space-x-px">
              {channels.map((type) => (
                <ChannelIcon key={type} type={type} />
              ))}
            </span>
          </li>
        );
      })}
    </DetailList>
  );
}

/** `total` counts all the items, also those past `MAX_LISTED_ITEMS` that the caller leaves out. */
function DetailList({ total, children }: { total: number; children: ReactNode }) {
  const hidden = total - MAX_LISTED_ITEMS;

  return (
    <div className="flex w-full items-start pb-1.5 pl-[21px] pr-[38px]">
      <span aria-hidden className="w-px self-stretch bg-[#71717a] opacity-25" />
      <ul className="flex min-w-0 flex-1 flex-col pl-[18px]">
        {children}
        {hidden > 0 ? <li className="py-1 text-xs leading-4 text-[#99a0ae]">and {hidden} more</li> : null}
      </ul>
    </div>
  );
}

function ProgressRow({ row, workflows }: { row: AgentProgressRow; workflows: AgentSetupWorkflowPreview[] }) {
  const isWorkflowsRow = row.id === AgentSetupStepEnum.WORKFLOWS_CREATED;
  const hasWorkflows = isWorkflowsRow && row.status === 'completed' && workflows.length > 0;
  const canOpen = hasWorkflows || row.details.length > 0;
  // A row opens by itself as soon as it has something to show, so the user does not miss what the agent did. It stays
  // closed once the user closes it.
  const [isOpen, setIsOpen] = useState(true);
  const isShown = canOpen && isOpen;

  const line = (
    <>
      <RowStatus status={row.status} />
      <span
        className={cn(
          'min-w-0 truncate text-[13px] font-medium leading-[1.1]',
          row.hint && 'shrink-0',
          row.status === 'pending' && 'text-[#99a0ae]',
          row.status === 'stalled' && 'text-[#18181b]',
          (row.status === 'completed' || row.status === 'current') && 'text-[#52525b]'
        )}
      >
        {row.title}
      </span>
      {row.hint ? (
        // The hint takes the free space of the line, so the row keeps its height.
        <span className="min-w-0 flex-1 truncate text-[13px] leading-[1.1] text-[#99a0ae]">{row.hint}</span>
      ) : (
        <span className="h-px min-w-0 flex-1" />
      )}
      {/* The time keeps its place when it is absent, so the row does not move when it comes. */}
      <span className="font-code min-w-7 whitespace-nowrap text-right text-[11px] leading-4 text-[#99a0ae]">
        {row.elapsed}
      </span>
      <img
        src={`${ASSETS}/chevron.svg`}
        alt=""
        className={cn(
          'size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none',
          isShown && 'rotate-90',
          !canOpen && 'invisible'
        )}
      />
    </>
  );

  const lineClassName = 'flex w-full items-center gap-2.5 px-3.5 py-2 text-left';

  return (
    <li className="flex w-full flex-col">
      {canOpen ? (
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((value) => !value)}
          className={cn(lineClassName, 'hover:bg-[#fafafa]', FOCUS_RING)}
        >
          {line}
        </button>
      ) : (
        <div className={lineClassName}>{line}</div>
      )}
      {isShown && hasWorkflows ? <WorkflowList workflows={workflows} /> : null}
      {isShown && !hasWorkflows ? (
        <DetailList total={row.details.length}>
          {row.details.slice(0, MAX_LISTED_ITEMS).map((detail) => (
            <li key={detail} className="font-code truncate py-1 text-xs leading-4 text-[#52525b]">
              {detail}
            </li>
          ))}
        </DetailList>
      ) : null}
    </li>
  );
}

/**
 * What the agent has done so far: its four steps and the workflows it created. When the agent has stalled, the
 * footer offers the prompt again, as the prompt card does. The footer keeps its height, so the card does not move.
 */
export function AgentProgressCard({
  rows,
  workflows,
  isStalled = false,
  onPromptUse,
}: {
  rows: AgentProgressRow[];
  workflows: AgentSetupWorkflowPreview[];
  isStalled?: boolean;
  onPromptUse?: (use: SetupPromptUse) => void;
}) {
  return (
    <div className="flex w-full flex-col rounded-xl border border-[#f2f5f8] bg-[#fbfbfb] px-1 pt-1">
      <ol
        aria-label="Agent steps"
        className="flex w-full flex-col overflow-hidden rounded-lg border border-[#e1e4ea] bg-white py-1.5"
      >
        {rows.map((row) => (
          <ProgressRow key={row.id} row={row} workflows={workflows} />
        ))}
      </ol>
      {/* On a narrow screen the buttons wrap under the docs link. Both sets of buttons are laid out and one is
          unseen, so the footer is as tall as the taller set and the card does not move when the agent stalls. */}
      <div className="flex min-h-10 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-px py-1">
        <DocsLink />
        <div className="ml-auto grid min-w-0 items-center justify-items-end">
          <div
            className={cn(
              'col-start-1 row-start-1 flex min-w-0 flex-wrap items-center justify-end gap-1.5',
              !isStalled && 'invisible'
            )}
          >
            {/* The key changes when the agent reports again. The button is then made anew, so an open agent menu closes with the buttons it belongs to. The buttons stay in the layout and keep the footer's height. */}
            <OpenInAgentButton key={isStalled ? 'stalled' : 'live'} onUse={onPromptUse} />
            <CopyPromptButton onUse={onPromptUse} />
          </div>
          <div className={cn('col-start-1 row-start-1', isStalled && 'invisible')}>
            <CopyPromptButton variant="stroke" onUse={onPromptUse} />
          </div>
        </div>
      </div>
    </div>
  );
}
