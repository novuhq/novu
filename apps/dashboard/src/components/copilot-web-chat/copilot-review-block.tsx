import type { AgentCardChild } from '@novu/js';
import { CopilotReviewActionEnum, type CopilotWorkflowStepChange } from '@novu/shared';
import { Fragment } from 'react';
import type { IconType } from 'react-icons';
import { RiArrowRightSLine, RiCheckLine, RiCloseLine, RiRefreshLine, RiRouteFill } from 'react-icons/ri';
import { useMatch, useNavigate, useParams } from 'react-router-dom';
import { LinkButton } from '@/components/primitives/button-link';
import { useWorkflowEditorRoutes } from '@/components/workflow-editor/use-workflow-editor-routes';
import { useEnvironment } from '@/context/environment/hooks';
import { buildRoute } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { CopilotChangeRow } from './copilot-change-row';
import { getCardButtonLabel } from './copilot-review-labels';
import { collectChangeRows, getReviewTurnSteps, getReviewWorkflowId } from './copilot-steps';
import { useCopilotWebChat } from './copilot-web-chat-context';
import {
  COPILOT_RAISED_SURFACE_SHADOW,
  type CopilotReviewCardState,
  canTryAgainReview,
} from './copilot-web-chat-utils';
import { useCopilotReviewAction } from './use-copilot-review-action';

type CardButtonChild = Extract<AgentCardChild, { type: 'button' }>;

const REVIEW_ACTION_ICONS: Record<CopilotReviewActionEnum, IconType> = {
  [CopilotReviewActionEnum.KEEP]: RiCheckLine,
  [CopilotReviewActionEnum.REVERT]: RiCloseLine,
  [CopilotReviewActionEnum.TRY_AGAIN]: RiRefreshLine,
};

const REVIEW_ACTION_ORDER = [
  CopilotReviewActionEnum.KEEP,
  CopilotReviewActionEnum.REVERT,
  CopilotReviewActionEnum.TRY_AGAIN,
] as const;

function Separator() {
  return (
    <span aria-hidden className="text-label-xsmall-plus text-fg-muted">
      ·
    </span>
  );
}

/** Takes the reader to the canvas, where the changes carry their badges and the review bar its count. */
function useReviewOnCanvas(): (() => void) | undefined {
  const { surface, close } = useCopilotWebChat();
  const { currentEnvironment } = useEnvironment();
  const { workflowSlug } = useParams<{ workflowSlug?: string }>();
  const { editWorkflowRoute } = useWorkflowEditorRoutes();
  const isOnCanvas = !!useMatch(editWorkflowRoute);
  const navigate = useNavigate();
  const environmentSlug = currentEnvironment?.slug;

  // The sidebar sits next to the canvas, so on it the link would do nothing.
  if (!environmentSlug || !workflowSlug || (isOnCanvas && surface !== 'popover')) return undefined;

  return () => {
    if (!isOnCanvas) void navigate(buildRoute(editWorkflowRoute, { environmentSlug, workflowSlug }));
    if (surface === 'popover') close();
  };
}

/**
 * `isOpenWorkflow`: the reviewed turn changed the workflow open on the page. A chat resumed from the history can be
 * another workflow's, whose name the page does not know and whose changes this canvas does not show.
 */
function SuggestedChanges({
  changes,
  isOpenWorkflow,
}: {
  changes: CopilotWorkflowStepChange[];
  isOpenWorkflow: boolean;
}) {
  const { pageContext } = useCopilotWebChat();
  const onReviewOnCanvas = useReviewOnCanvas();
  const reviewOnCanvas = isOpenWorkflow ? onReviewOnCanvas : undefined;
  const workflowLabel = isOpenWorkflow ? pageContext?.workflowLabel : undefined;

  return (
    <section
      aria-label="Suggested changes"
      className="flex flex-col rounded-[10px] border border-neutral-0 bg-subtle p-1"
    >
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <RiRouteFill aria-hidden className="size-3.5 shrink-0 text-fg-subtle" />
        <p className="min-w-0 flex-1 truncate font-code text-code-label-xsmall-plus uppercase text-fg-subtle">
          {workflowLabel ? `Suggested · ${workflowLabel}` : 'Suggested'}
        </p>
        <p className="shrink-0 font-code text-code-label-xsmall-plus uppercase text-fg-muted">
          {`${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`}
        </p>
      </div>
      <div className={cn('flex flex-col overflow-hidden rounded-md bg-base', COPILOT_RAISED_SURFACE_SHADOW)}>
        {changes.map((change) => (
          <CopilotChangeRow key={change.stepId} change={change} variant="card" />
        ))}
      </div>
      <div className="flex items-center gap-2 px-2 py-1.5">
        <p className="min-w-0 flex-1 truncate text-label-xsmall-plus text-fg-muted">On the canvas until you keep it</p>
        {reviewOnCanvas && (
          <LinkButton
            type="button"
            variant="gray"
            size="sm"
            className="text-label-xsmall-plus"
            trailingIcon={RiArrowRightSLine}
            onClick={reviewOnCanvas}
          >
            Review on canvas
          </LinkButton>
        )}
      </div>
    </section>
  );
}

function ReviewLinks({
  buttons,
  disabled,
  onClick,
}: {
  buttons: CardButtonChild[];
  disabled: boolean;
  onClick: (button: CardButtonChild) => void;
}) {
  const ordered = REVIEW_ACTION_ORDER.flatMap((actionId) => buttons.filter((button) => button.id === actionId));

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ordered.map((button, index) => (
        <Fragment key={button.id}>
          {index > 0 && <Separator />}
          <LinkButton
            type="button"
            variant="black"
            size="sm"
            className="text-label-xsmall-plus"
            trailingIcon={REVIEW_ACTION_ICONS[button.id as CopilotReviewActionEnum]}
            title={button.tooltip}
            disabled={disabled}
            onClick={() => onClick(button)}
          >
            {getCardButtonLabel(button)}
          </LinkButton>
        </Fragment>
      ))}
    </div>
  );
}

/** What a later turn's change to another workflow left of the review: it retired the snapshot and kept the changes. */
function AppliedRow() {
  return <span className="text-label-xsmall-plus text-fg-muted">Changes applied</span>;
}

/**
 * The Keep / Revert / Try again card of a turn that changed the workflow, as the design reads it: while it is open,
 * the review's changes as a Suggested card and quiet Keep all · Discard · Try again links, its changes counting every
 * turn that added to it. Nothing once a later turn's card carries the review on, and `Changes applied` once a later
 * change to another workflow kept them.
 */
export function CopilotReviewBlock({
  state,
  buttons,
  sourceMessageId,
}: {
  state: Exclude<CopilotReviewCardState, 'answered'>;
  buttons: CardButtonChild[];
  sourceMessageId: string;
}) {
  const { chat, pendingReviewMessageId, isBusy, open, pageContext } = useCopilotWebChat();
  // The clicked link locks, so hand the focus back to the composer.
  const { sendReviewAction, isChecking, confirmDialog } = useCopilotReviewAction({ onSend: open });
  const messages = chat?.messages ?? [];
  const disabled = isBusy || isChecking || pendingReviewMessageId === sourceMessageId;
  const onClick = (button: CardButtonChild) => {
    void sendReviewAction({ actionId: button.id, sourceMessageId, value: button.value });
  };

  switch (state) {
    case 'open': {
      const changes = collectChangeRows(getReviewTurnSteps(messages, sourceMessageId));
      // Try again resends the review's first message, so only while that is the user's last one.
      const links = canTryAgainReview(messages, sourceMessageId)
        ? buttons
        : buttons.filter((button) => button.id !== CopilotReviewActionEnum.TRY_AGAIN);
      const isOpenWorkflow =
        !!pageContext?.workflowId && getReviewWorkflowId(messages, sourceMessageId) === pageContext.workflowId;

      return (
        <div className="flex flex-col gap-4">
          <p className="text-label-xsmall-plus text-fg-muted">Suggestions are ready. You can discard them if needed.</p>
          {changes.length > 0 && <SuggestedChanges changes={changes} isOpenWorkflow={isOpenWorkflow} />}
          <ReviewLinks buttons={links} disabled={disabled} onClick={onClick} />
          {confirmDialog}
        </div>
      );
    }
    case 'merged':
      return null;
    case 'replaced':
      return <AppliedRow />;
    default: {
      const unhandled: never = state;

      return unhandled;
    }
  }
}
