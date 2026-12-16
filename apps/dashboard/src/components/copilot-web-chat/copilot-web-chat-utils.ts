import type {
  AgentApprovalPart,
  AgentCardChild,
  AgentCardElement,
  AgentCardPart,
  AgentMessage,
  AgentToolPart,
} from '@novu/js';
import {
  AiWorkflowToolsEnum,
  CopilotAnswerToolEnum,
  type CopilotPageEnum,
  CopilotReviewActionEnum,
  type CopilotViewing,
  parseCopilotFixActionId,
  serializeCopilotViewing,
} from '@novu/shared';
import type { FC, SVGProps } from 'react';
import type { IconType } from 'react-icons';
import { parseReviewButtonValue } from './copilot-review-confirm';

// The plan branding the API appends to delivered replies (stored history has none), in the shapes it can take.
// Same pattern as the agents web-chat panel (`agent-message-to-thread-message.ts`), which strips it the same way.
const POWERED_BY =
  /(?:\n+)?(?:_*Powered by\s*\[[^\]]+\]\([^)]+\)_*|_*\[Powered by Novu\]\([^)]+\)_*|Powered by\s*<https?:\/\/[^|>]+\|[^>]+>|Powered by\s*<a\b[^>]*>[\s\S]*?<\/a>|Powered by Novu​?)\s*$/i;

function stripPoweredBy(text: string): string {
  return text.replace(POWERED_BY, '').trimEnd();
}

// The `reasoning` tool's arguments on a line of their own: the model sometimes writes them as reply text instead of
// calling the tool, and the bridge streams the text of every model call into the reply.
const REASONING_JSON =
  /^[ \t]*\{\s*"label"\s*:\s*"(?:[^"\\]|\\.)*"\s*,\s*"thought"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}[ \t]*$/gm;
// The line still streaming when it opens an object that may turn out to be one.
const STREAMING_OBJECT_LINE = /(^|\n)[ \t]*\{[^\n]*$/;

/** Drops the reasoning JSON from a reply. While it streams, an unfinished object is held back so it never flashes. */
function stripReasoningJson(text: string, streaming: boolean): string {
  const stripped = text.replace(REASONING_JSON, '');

  return (streaming ? stripped.replace(STREAMING_OBJECT_LINE, '$1') : stripped).trimStart();
}

/** The tools the Copilot agent emits (the same camelCase names on the direct and the MCP-backed suites). */
const WORKFLOW_WRITE_TOOL_NAMES: ReadonlySet<string> = new Set([
  AiWorkflowToolsEnum.SET_WORKFLOW_METADATA,
  AiWorkflowToolsEnum.ADD_STEP,
  AiWorkflowToolsEnum.ADD_STEP_IN_BETWEEN,
  AiWorkflowToolsEnum.EDIT_STEP_CONTENT,
  AiWorkflowToolsEnum.UPDATE_STEP_CONDITIONS,
  AiWorkflowToolsEnum.REMOVE_STEP,
  AiWorkflowToolsEnum.MOVE_STEP,
  AiWorkflowToolsEnum.UPDATE_PAYLOAD_SCHEMA,
]);

/** Tool names may arrive namespaced by the MCP server (`server__tool`), so match on the last segment. */
export function normalizeToolName(toolName: string): string {
  const parts = toolName.split(/__|\./);

  return parts[parts.length - 1] ?? toolName;
}

export function isWorkflowWriteTool(toolName: string): boolean {
  return WORKFLOW_WRITE_TOOL_NAMES.has(normalizeToolName(toolName));
}

const ANSWER_TOOL_NAMES: ReadonlySet<string> = new Set(Object.values(CopilotAnswerToolEnum));

const REVIEW_ACTION_IDS: ReadonlySet<string> = new Set(Object.values(CopilotReviewActionEnum));

/** Whether a card button is one of the Keep / Revert / Try again buttons the agent posts after it changed the workflow. */
export function isCopilotReviewActionId(actionId: string): boolean {
  return REVIEW_ACTION_IDS.has(actionId);
}

/** A card button click, sent back to the agent's `onAction`. */
export type CopilotCardAction = { actionId: string; sourceMessageId: string; value?: string };

export type CopilotPageContext = {
  workflowId?: string;
  stepId?: string;
  /** A dashboard page outside the workflow editor that `COPILOT_PAGES` turns on, and what it shows. */
  page?: CopilotPageEnum;
  viewing?: CopilotViewing;
  /** Human readable ids shown in chips. Not sent to the agent. */
  workflowLabel?: string;
  stepLabel?: string;
  /** The question about what is open on the page; leads its suggestions. Not sent to the agent. */
  question?: string;
  /** The workflow editor's new-chat suggestions for the open workflow or step. Not sent to the agent. */
  suggestions?: CopilotSuggestion[];
  /**
   * The workflow editor shows the workflow read-only (outside Development, a code workflow, or no Workflow write), so
   * the Copilot only discusses it. Not sent to the agent, which decides that itself.
   */
  readOnly?: boolean;
};

export type CopilotSuggestion = { label: string; icon?: IconType | FC<SVGProps<SVGSVGElement>> };

export type CopilotMessageMetadata = {
  environmentId?: string;
  workflowId?: string;
  stepId?: string;
  page?: CopilotPageEnum;
  /** `CopilotViewing` as JSON (`serializeCopilotViewing`): web-chat metadata keeps only scalar values. */
  viewing?: string;
};

export function buildCopilotMetadata(
  context: CopilotPageContext | undefined,
  environmentId: string | undefined
): CopilotMessageMetadata {
  const metadata: CopilotMessageMetadata = {};

  // The hosted tenant context is shared across environments, so the agent reads the viewed one from here.
  if (environmentId) metadata.environmentId = environmentId;
  if (context?.workflowId) metadata.workflowId = context.workflowId;
  if (context?.stepId) metadata.stepId = context.stepId;
  if (context?.page) metadata.page = context.page;
  const viewing = serializeCopilotViewing(context?.viewing);
  if (viewing) metadata.viewing = viewing;

  return metadata;
}

/** The composer chip: the open resource on a page, the workflow and step in the editor. */
export function getCopilotContextLabel(context: CopilotPageContext | undefined): string {
  if (context?.page) return context.viewing?.resource?.label ?? '';

  return [context?.workflowLabel, context?.stepLabel].filter(Boolean).join(' / ');
}

const CONVERSATION_STORAGE_PREFIX = 'novu-copilot-conversation:';

/** Last Copilot conversation for a scope (account + environment + workflow), so a reload resumes it. */
export function readStoredConversationId(scope: string | undefined): string | undefined {
  if (!scope) return undefined;

  try {
    return window.localStorage.getItem(`${CONVERSATION_STORAGE_PREFIX}${scope}`) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeStoredConversationId(scope: string | undefined, conversationId: string | undefined): void {
  if (!scope) return;

  try {
    const key = `${CONVERSATION_STORAGE_PREFIX}${scope}`;
    if (conversationId) window.localStorage.setItem(key, conversationId);
    else window.localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable (private mode, blocked site data); resuming is best-effort.
  }
}

/**
 * The raised white surface of the Copilot's cards: the hero's icon tile, the suggestions list, the settings card and the
 * Suggested card's rows.
 */
export const COPILOT_RAISED_SURFACE_SHADOW =
  'shadow-[0_0_0_1px_rgba(14,18,27,0.04),0_1px_2px_0_rgba(14,18,27,0.06),0_0_2px_0_rgba(14,18,27,0.08)]';

/** DOM id of the popover, so the launcher can tell when the focus sits in it while it animates out. */
export const COPILOT_POPOVER_ID = 'copilot-popover';

/** Over a sheet, the launcher and popover rise clear of its 57px footer, gliding with the sheet's 500ms slide-in. */
export const COPILOT_SHEET_LIFT_PX = 57;
export const COPILOT_SHEET_LIFT_TRANSITION = { duration: 0.5, ease: 'easeInOut' } as const;

export type LauncherState = 'idle' | 'working' | 'ready' | 'error' | 'off';

export function deriveLauncherState(input: {
  isAvailable: boolean;
  isRunning: boolean;
  hasError: boolean;
  hasUnseenAnswer: boolean;
}): LauncherState {
  if (!input.isAvailable) return 'off';
  if (input.isRunning) return 'working';
  if (input.hasError) return 'error';
  if (input.hasUnseenAnswer) return 'ready';

  return 'idle';
}

/** `stopped`: the user stopped the run before this tool reported a result. */
export type ToolRowStatus = 'pending' | 'active' | 'done' | 'error' | 'stopped';
export type ToolChange = 'Added' | 'Edited' | 'Removed' | 'Moved';

export type ToolRow = {
  id: string;
  label: string;
  arg?: string;
  status: ToolRowStatus;
  change?: ToolChange;
  isWrite: boolean;
  /** The existing or new step a write tool targets; absent for workflow-level writes. */
  stepId?: string;
};

const TOOL_LABELS: Record<string, { label: string; change?: ToolChange }> = {
  [AiWorkflowToolsEnum.SET_WORKFLOW_METADATA]: { label: 'Editing workflow details', change: 'Edited' },
  [AiWorkflowToolsEnum.ADD_STEP]: { label: 'Adding step', change: 'Added' },
  [AiWorkflowToolsEnum.ADD_STEP_IN_BETWEEN]: { label: 'Adding step', change: 'Added' },
  [AiWorkflowToolsEnum.EDIT_STEP_CONTENT]: { label: 'Editing step content', change: 'Edited' },
  [AiWorkflowToolsEnum.UPDATE_STEP_CONDITIONS]: { label: 'Editing step conditions', change: 'Edited' },
  [AiWorkflowToolsEnum.REMOVE_STEP]: { label: 'Removing step', change: 'Removed' },
  [AiWorkflowToolsEnum.MOVE_STEP]: { label: 'Moving step', change: 'Moved' },
  [AiWorkflowToolsEnum.UPDATE_PAYLOAD_SCHEMA]: { label: 'Editing payload schema', change: 'Edited' },
};

function humanizeToolName(toolName: string): string {
  const words = normalizeToolName(toolName).replace(/_/g, ' ').trim();

  return words.charAt(0).toUpperCase() + words.slice(1);
}

const ARG_KEYS = ['stepId', 'name', 'stepName', 'workflowId', 'type', 'afterStepId'] as const;

function pickKeyArg(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;

  for (const key of ARG_KEYS) {
    const value = input[key];
    if (typeof value === 'string' && value) return value;
  }

  return undefined;
}

/** Step tools send `stepId` at the top level, except add/edit content which nest it under `step`. */
function pickTargetStepId(input: Record<string, unknown> | undefined): string | undefined {
  const nested = input?.step;
  const nestedStepId =
    typeof nested === 'object' && nested !== null ? (nested as { stepId?: unknown }).stepId : undefined;
  const stepId = input?.stepId ?? nestedStepId;

  return typeof stepId === 'string' && stepId ? stepId : undefined;
}

export function toolPartToRow(
  part: Pick<AgentToolPart, 'toolUseId' | 'toolName' | 'input' | 'state'>,
  isStopped = false
): ToolRow {
  const known = TOOL_LABELS[normalizeToolName(part.toolName)];
  let status: ToolRowStatus = isStopped ? 'stopped' : 'active';

  if (part.state === 'output-available') status = 'done';
  else if (part.state === 'output-error') status = 'error';

  return {
    id: part.toolUseId,
    label: known?.label ?? humanizeToolName(part.toolName),
    arg: pickKeyArg(part.input),
    status,
    change: known?.change,
    isWrite: isWorkflowWriteTool(part.toolName),
    stepId: pickTargetStepId(part.input),
  };
}

export type ToolGroupSummary = { isRunning: boolean; title: string };

export function summarizeToolGroup(rows: readonly ToolRow[]): ToolGroupSummary {
  const isRunning = rows.some((row) => row.status === 'active' || row.status === 'pending');
  const doneWrites = rows.filter((row) => row.isWrite && row.status === 'done');
  const stepCount = new Set(doneWrites.flatMap((row) => (row.stepId ? [row.stepId] : []))).size;

  if (isRunning) return { isRunning, title: 'Editing workflow' };
  if (stepCount > 0) return { isRunning, title: `Edited ${stepCount} ${stepCount === 1 ? 'step' : 'steps'}` };
  if (doneWrites.length > 0) return { isRunning, title: 'Edited workflow' };

  return { isRunning, title: `Used ${rows.length} ${rows.length === 1 ? 'tool' : 'tools'}` };
}

export type AssistantBlock =
  | { kind: 'text'; key: string; text: string; streaming: boolean }
  | { kind: 'choices'; key: string; choices: string[]; streaming: boolean }
  | { kind: 'thinking'; key: string; text: string; streaming: boolean }
  | { kind: 'tools'; key: string; rows: ToolRow[] }
  | { kind: 'card'; key: string; card: AgentCardElement; sourceMessageId: string }
  | { kind: 'approval'; key: string; part: AgentApprovalPart };

// The Copilot's web-chat prompt (`buildWebChatDeliveryContext` in the enterprise agents package) asks for this fence.
const CHOICES_FENCE = { marker: '```', info: 'choices' };
const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})\s*(.*?)\s*$/;
const LIST_MARKER = /^(?:[-*•]|\d+[.)])\s+/;

type CodeFence = { marker: string; info: string };

function readCodeFence(line: string): CodeFence | undefined {
  const match = CODE_FENCE.exec(line);

  return match ? { marker: match[1], info: match[2] } : undefined;
}

/** Whether `fence` closes a code block opened with `marker`: the same character, at least as many, no info string. */
function closesCodeBlock(fence: CodeFence | undefined, marker: string): boolean {
  return !!fence && !fence.info && fence.marker[0] === marker[0] && fence.marker.length >= marker.length;
}

/** The marker of the code block open after a line with `fence`, given the one open before it. */
function nextOpenCodeMarker(openMarker: string | undefined, fence: CodeFence | undefined): string | undefined {
  if (openMarker) return closesCodeBlock(fence, openMarker) ? undefined : openMarker;

  return fence?.marker;
}

function isChoicesFence(fence: CodeFence | undefined): boolean {
  return fence?.marker === CHOICES_FENCE.marker && fence.info === CHOICES_FENCE.info;
}

export type ReplySegment = { kind: 'text'; text: string } | { kind: 'choices'; choices: string[] };

/**
 * Splits a reply around its ```choices blocks, where each line is one option the user can pick. A block whose closing
 * fence hasn't streamed in yet runs to the end of the text. Inside another code block, a ```choices line is code.
 */
export function splitChoices(text: string): ReplySegment[] {
  const segments: ReplySegment[] = [];
  let textLines: string[] = [];
  let choices: string[] | undefined;
  let openCodeMarker: string | undefined;

  const flushText = () => {
    const segmentText = textLines.join('\n');
    if (segmentText.trim()) segments.push({ kind: 'text', text: segmentText });
    textLines = [];
  };

  for (const line of text.split('\n')) {
    const fence = readCodeFence(line);

    if (choices) {
      if (closesCodeBlock(fence, CHOICES_FENCE.marker)) {
        segments.push({ kind: 'choices', choices });
        choices = undefined;
      } else {
        const choice = line.trim().replace(LIST_MARKER, '').trim();
        if (choice) choices.push(choice);
      }
    } else if (!openCodeMarker && isChoicesFence(fence)) {
      flushText();
      choices = [];
    } else {
      textLines.push(line);
      openCodeMarker = nextOpenCodeMarker(openCodeMarker, fence);
    }
  }

  flushText();
  if (choices) segments.push({ kind: 'choices', choices });

  return segments;
}

function pushTextBlocks(blocks: AssistantBlock[], key: string, text: string, streaming: boolean): void {
  const segments = splitChoices(text);

  segments.forEach((segment, index) => {
    const segmentKey = index === 0 ? key : `${key}:${index}`;
    const isStreaming = streaming && index === segments.length - 1;

    if (segment.kind === 'text') {
      blocks.push({ kind: 'text', key: segmentKey, text: segment.text, streaming: isStreaming });
    } else if (segment.choices.length > 0) {
      blocks.push({ kind: 'choices', key: segmentKey, choices: segment.choices, streaming: isStreaming });
    }
  });
}

/**
 * Groups consecutive tool parts into one block, splits choices out of the text and drops what this UI does not
 * render: the "Powered by Novu" footer the API appends to replies and the reasoning JSON the model can write as text
 * (both are in the saved text, so restored threads carry them too), and the calls that only put buttons under the
 * reply, whose card shows instead. The turn's checklist reads the `copilot.step` data parts itself.
 */
export function buildAssistantBlocks(message: AgentMessage): AssistantBlock[] {
  const blocks: AssistantBlock[] = [];

  message.parts.forEach((part, index) => {
    const key = `${message.id}:${index}`;

    if (part.type === 'text') {
      const streaming = part.state === 'streaming';
      const text = stripReasoningJson(stripPoweredBy(part.text), streaming);
      if (!text.trim()) return;
      pushTextBlocks(blocks, key, text, streaming);
    } else if (part.type === 'thinking') {
      blocks.push({ kind: 'thinking', key, text: part.text, streaming: part.state === 'streaming' });
    } else if (part.type === 'tool') {
      if (ANSWER_TOOL_NAMES.has(normalizeToolName(part.toolName))) return;

      const row = toolPartToRow(part, message.stopped);
      const last = blocks[blocks.length - 1];

      if (last?.kind === 'tools') last.rows.push(row);
      else blocks.push({ kind: 'tools', key, rows: [row] });
    } else if (part.type === 'card') {
      blocks.push({ kind: 'card', key, card: part.card, sourceMessageId: part.sourceMessageId });
    } else if (part.type === 'approval') {
      blocks.push({ kind: 'approval', key, part });
    }
  });

  return blocks;
}

type CardActionChild = Extract<AgentCardChild, { type: 'actions' }>['children'][number];
type CardButtonChild = Extract<AgentCardChild, { type: 'button' }>;
type CardLinkButtonChild = Extract<CardActionChild, { type: 'link-button' }>;

function isCardButton(child: AgentCardChild | CardActionChild): child is CardButtonChild | CardLinkButtonChild {
  return child.type === 'button' || child.type === 'link-button';
}

/** The buttons the card renderer draws: in `actions`, in a `section`, or bare. */
function listCardButtons(children: readonly AgentCardChild[]): Array<CardButtonChild | CardLinkButtonChild> {
  return children.flatMap((child) => {
    if (child.type === 'actions') return child.children.filter(isCardButton);
    if (child.type === 'section') return listCardButtons(child.children);

    return isCardButton(child) ? [child] : [];
  });
}

/**
 * Whether a card takes part in the review: it holds the Keep / Revert / Try again buttons, or it is the buttonless
 * note that answered a click. A card of next steps or of a review's issues leaves the review buttons above it open.
 */
function isReviewCard(card: AgentCardElement): boolean {
  const buttons = listCardButtons(card.children);

  return (
    buttons.length === 0 || buttons.some((button) => button.type === 'button' && isCopilotReviewActionId(button.id))
  );
}

function getLastReviewCardPart(messages: readonly AgentMessage[]): AgentCardPart | undefined {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex--) {
    const parts = messages[messageIndex].parts;

    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex--) {
      const part = parts[partIndex];
      if (part.type === 'card' && isReviewCard(part.card)) return part;
    }
  }

  return undefined;
}

/** One issue of a workflow review: a row with the step it is on and a Fix button that sends `fix`. */
export type CopilotIssueRow = { workflowId: string; stepId?: string; stepName?: string; title: string; fix: string };

/** The issues a review card lists, one per section that holds a Fix button; none for any other card. */
export function readCopilotIssueRows(card: AgentCardElement): CopilotIssueRow[] {
  return card.children.flatMap((child): CopilotIssueRow[] => {
    if (child.type !== 'section') return [];

    const fixButton = listCardButtons(child.children).find(
      (button): button is CardButtonChild =>
        button.type === 'button' && parseCopilotFixActionId(button.id) !== undefined && !!button.value
    );
    const issue = fixButton && parseCopilotFixActionId(fixButton.id);
    const title = child.children.find((item) => item.type === 'text');
    if (!issue || !fixButton?.value || title?.type !== 'text') return [];

    const fields = child.children.flatMap((item) => (item.type === 'fields' ? item.children : []));
    const stepName = fields.find((field) => field.label === 'Step')?.value;

    return [{ ...issue, stepName, title: title.content, fix: fixButton.value }];
  });
}

/**
 * The issues of the thread's newest workflow review that are still open: the user hasn't sent an issue's fix (a
 * click on its Fix button sends it as is) since the review was posted.
 */
export function getOpenCopilotIssues(messages: readonly AgentMessage[]): CopilotIssueRow[] {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex--) {
    const rows = messages[messageIndex].parts.flatMap((part) =>
      part.type === 'card' ? readCopilotIssueRows(part.card) : []
    );
    if (rows.length === 0) continue;

    const sentSince = getSentUserTexts(messages.slice(messageIndex + 1));

    return rows.filter((row) => !sentSince.has(row.fix));
  }

  return [];
}

/**
 * How many open issues each step of the workflow has, as `[stepId, count]` pairs in step order of first mention. A
 * chat a link carried over from another workflow keeps that workflow's review, whose stepIds can repeat here.
 */
export function countCopilotIssuesByStep(
  rows: readonly CopilotIssueRow[],
  workflowId: string | undefined
): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.stepId && row.workflowId === workflowId) counts.set(row.stepId, (counts.get(row.stepId) ?? 0) + 1);
  }

  return [...counts];
}

function isEnabledReviewButton(child: AgentCardChild | CardActionChild): child is CardButtonChild {
  return child.type === 'button' && isCopilotReviewActionId(child.id) && !child.disabled;
}

/** Walks the containers the card renderer draws (`actions`, `section`, a bare `button`) for enabled review buttons. */
export function listEnabledReviewButtons(children: readonly AgentCardChild[]): CardButtonChild[] {
  return children.flatMap((child) => {
    if (child.type === 'actions') return child.children.filter(isEnabledReviewButton);
    if (child.type === 'section') return listEnabledReviewButtons(child.children);

    return isEnabledReviewButton(child) ? [child] : [];
  });
}

function findCardPart(message: AgentMessage, sourceMessageId?: string): AgentCardPart | undefined {
  return message.parts.find(
    (part): part is AgentCardPart =>
      part.type === 'card' && (sourceMessageId === undefined || part.sourceMessageId === sourceMessageId)
  );
}

function hasReviewButtons(card: AgentCardPart): boolean {
  return listEnabledReviewButtons(card.card.children).length > 0;
}

/** The snapshot a review card's buttons act on: a later turn that adds to the review posts a card with the same one. */
function getReviewSnapshotId(card: AgentCardPart): string | undefined {
  return parseReviewButtonValue(listEnabledReviewButtons(card.card.children)[0]?.value).snapshotId;
}

function findCardIndex(messages: readonly AgentMessage[], sourceMessageId: string): number {
  return messages.findIndex((message) => !!findCardPart(message, sourceMessageId));
}

/** Where the replies to the user message before `index` start: right after it, or at 0 when there is none. */
export function findRepliesStart(messages: readonly AgentMessage[], index: number): number {
  let start = index;
  while (start > 0 && messages[start - 1].role !== 'user') start--;

  return start;
}

function hasCard(message: AgentMessage): boolean {
  return message.parts.some((part) => part.type === 'card');
}

function hasText(message: AgentMessage): boolean {
  return message.parts.some((part) => part.type === 'text' && part.text.trim().length > 0);
}

/**
 * Whether the card at `cardIndex` is a stopped turn's that landed after the user's next message. Only such a card lands
 * after a newer message, since the agent posts it once the stop settled; so it is one the newer turn has not replied
 * (or stopped) before, when the stopped turn ahead of that message has no card yet.
 */
export function isLateStoppedCard(messages: readonly AgentMessage[], cardIndex: number): boolean {
  const start = findRepliesStart(messages, cardIndex);
  const promptIndex = start - 1;
  if (promptIndex <= 0 || messages.slice(start, cardIndex).some((message) => message.stopped || hasText(message))) {
    return false;
  }

  const earlierTurn = messages.slice(findRepliesStart(messages, promptIndex), promptIndex);

  return earlierTurn.some((message) => message.stopped) && !earlierTurn.some(hasCard);
}

/**
 * Where a review card stands, like Cursor's review: `open` offers Keep all · Discard · Try again; `merged` once a
 * later turn changed the workflow again and added to this review, whose card below carries it on; `replaced` once a
 * later turn changed another workflow, which retired this card's snapshot and so kept its changes; `answered` once a
 * click was answered (a buttonless note card follows). Sending a message never decides a review: it stays open. So
 * does it after a plain-text reply (a revert that failed) or a later card of next steps or issues, which takes no part
 * in the review. `undefined` for other cards.
 */
export type CopilotReviewCardState = 'open' | 'merged' | 'replaced' | 'answered';

export function getReviewCardState(
  messages: readonly AgentMessage[],
  sourceMessageId: string
): CopilotReviewCardState | undefined {
  const index = findCardIndex(messages, sourceMessageId);
  const card = index >= 0 ? findCardPart(messages[index], sourceMessageId) : undefined;
  if (!card || !hasReviewButtons(card)) return undefined;

  for (const later of messages.slice(index + 1)) {
    const laterCard = findCardPart(later);
    if (!laterCard || !isReviewCard(laterCard.card)) continue;
    if (!hasReviewButtons(laterCard)) return 'answered';

    return getReviewSnapshotId(laterCard) === getReviewSnapshotId(card) ? 'merged' : 'replaced';
  }

  return 'open';
}

/**
 * The messages a review card covers, as `[start, end)` indexes into the thread: from the review before it, once
 * answered or replaced, to the next review card, which is the end of the thread while this one is open. A turn that
 * changes the workflow while a review is open saves into it, also one that ends without a card (a Stop, an approval,
 * an error), so its changes count; and so do those of an earlier turn whose card never came, whose snapshot the review
 * took over. `undefined` for a card that is not in the thread.
 */
export function getReviewSpan(
  messages: readonly AgentMessage[],
  sourceMessageId: string
): { start: number; end: number } | undefined {
  const index = findCardIndex(messages, sourceMessageId);
  const card = index >= 0 ? findCardPart(messages[index], sourceMessageId) : undefined;
  if (!card) return undefined;

  const snapshotId = getReviewSnapshotId(card);
  const isOtherReview = (message: AgentMessage) => {
    const other = findCardPart(message);

    return !!other && isReviewCard(other.card) && getReviewSnapshotId(other) !== snapshotId;
  };
  const isLaterReviewCard = (message: AgentMessage) => {
    const later = findCardPart(message);

    return !!later && isReviewCard(later.card);
  };

  let start = index;
  while (start > 0 && !isOtherReview(messages[start - 1])) start--;
  const next = messages.findIndex((message, laterIndex) => laterIndex > index && isLaterReviewCard(message));

  return { start, end: next < 0 ? messages.length : next };
}

/**
 * Whether the review card can still offer Try again, which reverts the review and resends the message its turn
 * answered: only while that is the last message the user sent. A stopped turn's card that landed after the user's next
 * message never can, since it would resend the stopped one. The Copilot leaves Try again off a card that covers several
 * turns, and an earlier card of the review renders nothing.
 */
export function canTryAgainReview(messages: readonly AgentMessage[], sourceMessageId: string): boolean {
  const index = findCardIndex(messages, sourceMessageId);
  if (index < 0 || isLateStoppedCard(messages, index)) return false;

  return !messages.slice(index + 1).some((later) => later.role === 'user' && later.status !== 'failed');
}

export type OpenReviewActions = { keep?: CopilotCardAction; revert?: CopilotCardAction };

/**
 * The clicks `CopilotCardBlock` sends for the Keep / Revert buttons the user can click now, each with its button's
 * own `value`. Only an `open` card offers them (answering a click posts a newer buttonless card that supersedes it,
 * and a later turn's card carries a review on), and not while a click on it is still waiting for the agent. Mirrors
 * when the card renders those buttons enabled, minus its `isBusy` lock.
 */
export function getOpenReviewActions(
  messages: readonly AgentMessage[],
  pendingReviewMessageId?: string
): OpenReviewActions {
  const card = getLastReviewCardPart(messages);

  if (!card || card.sourceMessageId === pendingReviewMessageId) return {};
  if (getReviewCardState(messages, card.sourceMessageId) !== 'open') return {};

  const buttons = listEnabledReviewButtons(card.card.children);
  const toAction = (actionId: CopilotReviewActionEnum): CopilotCardAction | undefined => {
    const button = buttons.find((candidate) => candidate.id === actionId);

    return button ? { actionId: button.id, sourceMessageId: card.sourceMessageId, value: button.value } : undefined;
  };

  return { keep: toAction(CopilotReviewActionEnum.KEEP), revert: toAction(CopilotReviewActionEnum.REVERT) };
}

/** The text of the last user message before the message that holds the card. */
function getPromptBeforeCard(messages: readonly AgentMessage[], sourceMessageId: string): string | undefined {
  const cardIndex = messages.findIndex((message) =>
    message.parts.some((part) => part.type === 'card' && part.sourceMessageId === sourceMessageId)
  );

  for (let index = cardIndex - 1; index >= 0; index--) {
    if (messages[index].role === 'user') return getUserMessageText(messages[index]) || undefined;
  }

  return undefined;
}

function readPromptMessageId(data: unknown): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined;

  const { promptMessageId } = data as { promptMessageId?: unknown };

  return typeof promptMessageId === 'string' ? promptMessageId : undefined;
}

function findNamedPrompt(messages: readonly AgentMessage[], readyEventData: unknown): AgentMessage | undefined {
  const promptMessageId = readPromptMessageId(readyEventData);

  return messages.find((message) => message.role === 'user' && message.id === promptMessageId);
}

/**
 * The prompt a Try again click resends: the user message the Copilot's ready event names. The user may have sent
 * another one before a stopped turn's card arrived, so the last user message before the card is only the fallback.
 */
export function getTryAgainPrompt(
  messages: readonly AgentMessage[],
  readyEventData: unknown,
  cardSourceMessageId: string
): string | undefined {
  const prompt = findNamedPrompt(messages, readyEventData);

  return (prompt && getUserMessageText(prompt)) || getPromptBeforeCard(messages, cardSourceMessageId);
}

const MAX_TRY_AGAIN_HISTORY_PAGES = 20;

type OlderHistoryPage = { data?: { messages: AgentMessage[]; hasMore: boolean }; error?: unknown };

/**
 * {@link getTryAgainPrompt}, after loading older history until the named prompt is in it: a resumed chat holds only
 * the newest page, and resending a nearby message instead would rebuild something the user did not ask for.
 */
export async function loadTryAgainPrompt({
  messages,
  hasMore,
  fetchMore,
  readyEventData,
  cardSourceMessageId,
}: {
  messages: readonly AgentMessage[];
  hasMore: boolean;
  fetchMore: () => Promise<OlderHistoryPage>;
  readyEventData: unknown;
  cardSourceMessageId: string;
}): Promise<string | undefined> {
  let loaded = messages;
  let canLoadMore = hasMore;

  for (
    let page = 0;
    readPromptMessageId(readyEventData) &&
    !findNamedPrompt(loaded, readyEventData) &&
    canLoadMore &&
    page < MAX_TRY_AGAIN_HISTORY_PAGES;
    page++
  ) {
    const { data, error } = await fetchMore();
    if (error || !data) break;

    loaded = data.messages;
    canLoadMore = data.hasMore;
  }

  return getTryAgainPrompt(loaded, readyEventData, cardSourceMessageId);
}

function findPromptBefore(messages: readonly AgentMessage[], messageId: string): AgentMessage | undefined {
  for (let index = messages.findIndex((message) => message.id === messageId) - 1; index >= 0; index--) {
    if (messages[index].role === 'user') return messages[index];
  }

  return undefined;
}

/**
 * The text of the user message a stopped reply answers, for Resume. A resumed chat holds only the newest page of
 * history, and a long turn's events can push its prompt onto an older one, so older pages load until it shows.
 */
export async function loadStoppedPrompt({
  messages,
  hasMore,
  fetchMore,
  stoppedMessageId,
}: {
  messages: readonly AgentMessage[];
  hasMore: boolean;
  fetchMore: () => Promise<OlderHistoryPage>;
  stoppedMessageId: string;
}): Promise<string | undefined> {
  let loaded = messages;
  let canLoadMore = hasMore && messages.some((message) => message.id === stoppedMessageId);

  for (
    let page = 0;
    !findPromptBefore(loaded, stoppedMessageId) && canLoadMore && page < MAX_TRY_AGAIN_HISTORY_PAGES;
    page++
  ) {
    const { data, error } = await fetchMore();
    if (error || !data) break;

    loaded = data.messages;
    canLoadMore = data.hasMore;
  }

  const prompt = findPromptBefore(loaded, stoppedMessageId);

  return prompt ? getUserMessageText(prompt) || undefined : undefined;
}

/** The last message is a user send the server never accepted (it stays in the thread and can be retried). */
export function getFailedSend(messages: readonly AgentMessage[]): AgentMessage | undefined {
  const last = messages[messages.length - 1];

  return last?.role === 'user' && last.status === 'failed' ? last : undefined;
}

// The API sends this default typing status for every agent; the Copilot shows its own label instead.
const PLATFORM_DEFAULT_TYPING_STATUS = /^thinking(\.\.\.|…)$/i;

/** The agent's typing status to show, or `undefined` for the Copilot's default label. */
export function getCopilotTypingLabel(status: string | undefined): string | undefined {
  const trimmed = status?.trim();
  if (!trimmed || PLATFORM_DEFAULT_TYPING_STATUS.test(trimmed)) return undefined;

  return trimmed;
}

/** Whether the thread still needs a placeholder: nothing from the agent is visible after the last user message. */
export function hasPendingReplyGap(messages: readonly AgentMessage[]): boolean {
  const last = messages[messages.length - 1];
  if (!last) return false;
  if (last.role === 'user') return last.status !== 'failed';

  return buildAssistantBlocks(last).length === 0;
}

function isCardMessage(message: AgentMessage): boolean {
  return message.role === 'assistant' && message.parts.some((part) => part.type === 'card');
}

/** An assistant reply that shows text or choices (a "Powered by" footer alone does not count) and holds no card. */
function isTextReply(message: AgentMessage): boolean {
  return (
    message.role === 'assistant' &&
    !message.stopped &&
    !isCardMessage(message) &&
    buildAssistantBlocks(message).some((block) => block.kind === 'text' || block.kind === 'choices')
  );
}

/**
 * A stopped run can save its review card before the tail of its partial reply lands, and `@novu/js` then keeps the
 * stop mark where it was, so the turn reads "Stopped", the card, then the text. This moves the reply that lands right
 * after the card(s) in front of them and hands it the mark, as `@novu/js` does when no card is in between: text,
 * "Stopped", then the card(s). History replays in the same order, so live and restored threads match.
 */
export function orderStoppedTurns(messages: readonly AgentMessage[]): AgentMessage[] {
  const ordered: AgentMessage[] = [];
  let index = 0;

  while (index < messages.length) {
    const message = messages[index];
    let cardsEnd = index + 1;
    if (message.role === 'assistant' && message.stopped) {
      while (cardsEnd < messages.length && isCardMessage(messages[cardsEnd])) cardsEnd++;
    }
    const lateReply = messages[cardsEnd];

    if (cardsEnd === index + 1 || !lateReply || !isTextReply(lateReply)) {
      ordered.push(message);
      index++;
      continue;
    }

    // A message with no parts was only the placeholder that carried the mark.
    if (message.parts.length > 0) ordered.push({ ...message, stopped: undefined });
    ordered.push({ ...lateReply, stopped: true }, ...messages.slice(index + 1, cardsEnd));
    index = cardsEnd + 1;
  }

  return ordered;
}

const RESUME_PREFIX = 'Continue where you left off';

/**
 * Whether a user message is the one Resume sent. The thread shows it as a short "Resumed" marker: as a bubble it read
 * as the user asking again, with the stopped request repeated.
 */
export function isResumePrompt(text: string): boolean {
  return text === `${RESUME_PREFIX}.` || text.startsWith(`${RESUME_PREFIX}: `);
}

/**
 * The message Resume sends after a stopped turn. The Copilot's input guard reads a message without the thread, so it
 * carries the stopped request: "Continue" alone could be turned away as off topic.
 */
export function buildResumePrompt(stoppedPrompt: string | undefined): string {
  const prompt = stoppedPrompt?.trim();
  if (!prompt) return `${RESUME_PREFIX}.`;
  if (prompt.startsWith(RESUME_PREFIX)) return prompt;

  return `${RESUME_PREFIX}: ${prompt}`;
}

export function getUserMessageText(message: AgentMessage): string {
  return message.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim();
}

/** The text of the first user message after the message `messageId`, once the user has replied to it. */
export function getReplyAfter(messages: readonly AgentMessage[], messageId: string): string | undefined {
  const index = messages.findIndex((message) => message.id === messageId);
  if (index === -1) return undefined;

  const reply = messages.slice(index + 1).find((message) => message.role === 'user');

  return reply ? getUserMessageText(reply) : undefined;
}

/** The texts of the user messages that weren't lost: a send that failed stays in the thread, offering Retry. */
export function getSentUserTexts(messages: readonly AgentMessage[]): Set<string> {
  return new Set(
    messages.filter((message) => message.role === 'user' && message.status !== 'failed').map(getUserMessageText)
  );
}

export type CopilotLinkKind = 'dashboard' | 'external' | 'text';

/**
 * How the Copilot shows a link in its reply: a dashboard page opens in place and keeps the chat, another site asks
 * first, and anything else stays plain text, such as an email address the markdown turned into a mail link or a
 * `#fragment`, which resolves against the origin and would leave the page.
 */
export function getCopilotLinkKind(href: string | undefined, origin: string): CopilotLinkKind {
  if (!href || href.startsWith('#')) return 'text';

  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return 'text';
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'text';

  return url.origin === origin ? 'dashboard' : 'external';
}

/** A click that asks the browser for another tab or window keeps the browser's behaviour. */
export function isModifiedClick(event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>) {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/** The in-app path of a dashboard link, for the router; `undefined` for a link out of the dashboard. */
export function toDashboardPath(url: string, origin: string): string | undefined {
  try {
    const parsed = new URL(url, origin);
    if (parsed.origin !== origin) return undefined;

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return undefined;
  }
}
