import type { StepTypeEnum } from '../types';

/**
 * Custom agent event the Copilot emits on web chat after a tool call changed the workflow, so the dashboard
 * refreshes the canvas while the run is still going.
 */
export const COPILOT_WORKFLOW_UPDATED_EVENT = 'copilot.workflow-updated';

/**
 * Custom agent event the Copilot emits on web chat once a Try again click reverted the turn, so the dashboard
 * resends that turn's prompt. Its data names the card (`sourceMessageId`) and the user message the turn answered
 * (`promptMessageId`).
 */
export const COPILOT_TRY_AGAIN_READY_EVENT = 'copilot.try-again-ready';

/**
 * Custom agent event the Copilot emits on web chat after each tool call of a turn, so the dashboard lists what the
 * turn did as a checklist and the steps it changed as change rows. History keeps it, so restored threads list it too.
 */
export const COPILOT_STEP_EVENT = 'copilot.step';

/** Button ids of the Keep / Revert / Try again card the Copilot posts after a web-chat turn changed the workflow. */
export enum CopilotReviewActionEnum {
  KEEP = 'copilot.keep',
  REVERT = 'copilot.revert',
  TRY_AGAIN = 'copilot.try-again',
}

/** What a Copilot tool call did to a workflow step. */
export enum CopilotWorkflowChangeEnum {
  ADDED = 'added',
  EDITED = 'edited',
  REMOVED = 'removed',
  MOVED = 'moved',
}

/** The workflow step a Copilot tool call changed. */
export type CopilotWorkflowStepChange = {
  kind: CopilotWorkflowChangeEnum;
  stepId: string;
  stepName: string;
  stepType: StepTypeEnum;
};

/** The data of {@link COPILOT_STEP_EVENT}. */
export type CopilotStepEventData = {
  /** The tool call. A call the agent retried sends it again, and the later event replaces the earlier row. */
  id: string;
  /** What the call did, as the checklist reads once it is done ("Added Email Step", "Checked Activity"). */
  label: string;
  /** Shown when the checklist row is expanded: the plan the `reasoning` tool shared. */
  detail?: string;
  /** The step the call changed. Reads and calls that change the workflow itself (metadata, payload schema) have none. */
  change?: CopilotWorkflowStepChange;
  isError?: boolean;
  /** Time from the start of the turn to the end of this call, so "Thought for Xs" reads the same live and restored. */
  elapsedMs: number;
};

/**
 * Custom agent event the Copilot emits on web chat once it finished an answer: how long it worked before answering,
 * the plan it shared on the way, and what the user may want to do next. Its data is a `CopilotAnswerDetails`.
 */
export const COPILOT_ANSWER_DETAILS_EVENT = 'copilot.answer-details';

/** A next step offered under an answer: `text` is sent to the Copilot, unless `url` names the dashboard page it opens. */
export type CopilotFollowUp = {
  text: string;
  url?: string;
};

export type CopilotAnswerDetails = {
  /** From the user's message until the Copilot started writing its answer. */
  thoughtMs: number;
  /** The plans the Copilot shared while it worked, in markdown, oldest first. */
  thoughts: string[];
  /** At most `COPILOT_FOLLOW_UPS_LIMIT`, the likeliest first. */
  followUps: CopilotFollowUp[];
  /**
   * False once the turn read text from outside the organization, such as an agent conversation. A picked choice is sent
   * as the user's own message, which the next turn's write gate trusts, so the reply's choices are clickable only when
   * this is true.
   */
  asksAllowed: boolean;
};

export const COPILOT_FOLLOW_UPS_LIMIT = 3;

/**
 * Custom agent event the Copilot emits on web chat for each result it shows as a card below its answer: a chart, a
 * list of items to open or pick, or a checklist with fixes. Its data is a `CopilotResultCard`.
 */
export const COPILOT_RESULT_CARD_EVENT = 'copilot.result-card';

/** A card button: sends `ask` to the Copilot as the user's next message, or opens `url`, a dashboard page. */
export type CopilotResultAction = { label: string } & ({ ask: string } | { url: string });

export type CopilotResultTone = 'success' | 'warning' | 'error' | 'neutral';

export type CopilotResultChartCard = {
  type: 'chart';
  title: string;
  chart: 'bar' | 'line';
  /** The x-axis labels. */
  categories: string[];
  /** Each series has one value per category. */
  series: Array<{ name: string; values: number[] }>;
};

export type CopilotResultListItem = {
  title: string;
  description?: string;
  status?: { label: string; tone: CopilotResultTone };
  /** Sent to the Copilot as the user's next message when the row is picked. */
  ask?: string;
  /** The dashboard page the row opens. */
  url?: string;
};

export type CopilotResultListCard = {
  type: 'list';
  title: string;
  items: CopilotResultListItem[];
};

export type CopilotChecklistItem = {
  status: 'pass' | 'warning' | 'fail';
  label: string;
  description?: string;
  fix?: CopilotResultAction;
};

export type CopilotResultChecklistCard = {
  type: 'checklist';
  title: string;
  items: CopilotChecklistItem[];
};

export type CopilotResultCard = CopilotResultChartCard | CopilotResultListCard | CopilotResultChecklistCard;

/** What a result card holds at most, so a card stays readable in the chat and its event stays small. */
export const COPILOT_RESULT_CARD_LIMITS = {
  listItems: 20,
  checklistItems: 12,
  chartCategories: 24,
  chartSeries: 4,
} as const;
