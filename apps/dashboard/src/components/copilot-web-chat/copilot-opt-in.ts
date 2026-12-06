import type { AgentMessage } from '@novu/js';
import type { CopilotStepEventData } from '@novu/shared';
import { COPILOT_SETTINGS_ANCHOR } from '@/components/settings/copilot-settings-utils';
import { ROUTES } from '@/utils/routes';
import type { CopilotBlockedReason } from './copilot-web-chat-context';
import { getUserMessageText } from './copilot-web-chat-utils';

/**
 * What the organization's Copilot switch does to one Copilot. `none`: it runs. `opt-in`: a dashboard page while an
 * admin has Copilot turned off takes questions but holds them, and asks to turn Copilot on. `pending`: a page waits for
 * the settings to know which. `cloud-only`: it can't run anywhere and says why.
 */
export type CopilotOffState = 'none' | 'opt-in' | 'pending' | 'cloud-only';

/**
 * The workflow editor keeps its Copilot while Copilot is turned off: its turns name a workflow and no page, which the
 * agent lets through (`isCopilotEditorTurn`). Only the cloud-only state reaches it, and that one never loads.
 */
export function getCopilotOffState({
  blockedReason,
  isLoading,
  isWorkflowEditor,
}: {
  blockedReason?: CopilotBlockedReason;
  isLoading: boolean;
  isWorkflowEditor: boolean;
}): CopilotOffState {
  if (blockedReason === 'cloud-only') return 'cloud-only';
  if (isWorkflowEditor) return 'none';
  if (isLoading) return 'pending';

  return blockedReason === 'turned-off' ? 'opt-in' : 'none';
}

/** Guided creation hands the prompt to the new workflow's editor Copilot, which keeps working while Copilot is off. */
export function isGuidedCreateAvailable(blockedReason: CopilotBlockedReason | undefined): boolean {
  return getCopilotOffState({ blockedReason, isLoading: false, isWorkflowEditor: true }) !== 'cloud-only';
}

/**
 * Where the newest question asked while Copilot is off stands: under the card (`asking`), waiting on an admin's
 * consent (`enabling`), released to be sent once the chat connects (`released`), or handed to the chat, which shows
 * it once its session answers (`sending`).
 */
export type CopilotHeldQuestionStatus = 'asking' | 'enabling' | 'released' | 'sending';

/** The questions a member asked on a page while Copilot was off, none of them sent. */
export type CopilotOptInThread = {
  /** Shown as the member's messages, oldest first. */
  questions: string[];
  /** The newest question's status while it is held; none after "Not now". */
  held?: CopilotHeldQuestionStatus;
};

export const EMPTY_OPT_IN_THREAD: CopilotOptInThread = { questions: [] };

function isUnderCard(held: CopilotHeldQuestionStatus | undefined): boolean {
  return held === 'asking' || held === 'enabling';
}

/** Copilot was turned on for it, so it is no longer the member's to drop or follow with another question. */
function isOnItsWay(held: CopilotHeldQuestionStatus | undefined): boolean {
  return held === 'released' || held === 'sending';
}

/** Holds the question under the card. The composer is locked while Copilot is being turned on for the last one. */
export function askWhileOff(thread: CopilotOptInThread, text: string): CopilotOptInThread {
  const question = text.trim();
  if (!question || thread.held === 'enabling' || isOnItsWay(thread.held)) return thread;

  return { questions: [...thread.questions, question], held: 'asking' };
}

/** "Not now": the card closes and the question stays unanswered. */
export function dismissHeldQuestion(thread: CopilotOptInThread): CopilotOptInThread {
  return isUnderCard(thread.held) ? { questions: thread.questions, held: undefined } : thread;
}

/** An admin chose "Enable Copilot"; the consent dialog is open. */
export function startEnabling(thread: CopilotOptInThread): CopilotOptInThread {
  return thread.held === 'asking' ? { ...thread, held: 'enabling' } : thread;
}

/** Copilot is on now: the held question goes out once the chat has connected. */
export function releaseHeldQuestion(thread: CopilotOptInThread): CopilotOptInThread {
  return isUnderCard(thread.held) ? { ...thread, held: 'released' } : thread;
}

/** The released question was handed to the chat; it is never sent again. */
export function markSending(thread: CopilotOptInThread): CopilotOptInThread {
  return thread.held === 'released' ? { ...thread, held: 'sending' } : thread;
}

/** A new chat, or closing it, leaves the unanswered questions behind. A question Copilot was turned on for still goes out. */
export function clearOptInThread(thread: CopilotOptInThread): CopilotOptInThread {
  return isOnItsWay(thread.held) ? thread : EMPTY_OPT_IN_THREAD;
}

export function getHeldQuestion(thread: CopilotOptInThread): string | undefined {
  return thread.held ? thread.questions.at(-1) : undefined;
}

/**
 * Send the released question once the chat is ready, or put it back in the composer when the chat failed to connect.
 * A question is only ever released by turning Copilot on from its card.
 */
export function getHeldQuestionAction({
  thread,
  isReady,
  isConnectFailed,
}: {
  thread: CopilotOptInThread;
  isReady: boolean;
  isConnectFailed: boolean;
}): 'wait' | 'send' | 'restore' {
  if (thread.held !== 'released') return 'wait';
  if (isReady) return 'send';

  return isConnectFailed ? 'restore' : 'wait';
}

/**
 * The held questions and the card take the conversation's place on a page while Copilot is off. They stay while it is
 * being turned on for the held question, until the chat has it: the save turns the switch on before it lands, the
 * question is released only after the settings were read again, and the chat shows it once its session answers.
 */
export function isOptInViewShown({
  offState,
  thread,
}: {
  offState: CopilotOffState;
  thread: CopilotOptInThread;
}): boolean {
  if (offState === 'opt-in') return true;

  return offState === 'none' && (thread.held === 'enabling' || isOnItsWay(thread.held));
}

const CHOOSE_AN_OPTION = 'Choose an option above to continue';

/** Admins answer the card before asking more; members can only ask, so their composer stays open. */
export function getOptInComposerLock({ thread, canChange }: { thread: CopilotOptInThread; canChange: boolean }): {
  isLocked: boolean;
  placeholder?: string;
} {
  if (isOnItsWay(thread.held)) return { isLocked: true };
  if (canChange && isUnderCard(thread.held)) return { isLocked: true, placeholder: CHOOSE_AN_OPTION };

  return { isLocked: false };
}

/** How many members can turn Copilot on; without a count to trust, it only says who can. */
export function formatCopilotAdminCount(count: number | undefined): string {
  if (count === undefined || !Number.isInteger(count) || count < 1) return 'Admins and Owners can enable it';

  return count === 1 ? '1 admin can enable it' : `${count} admins can enable it`;
}

/** What a member who can't turn Copilot on sends an admin: the Copilot section of Organization settings. */
export function getCopilotRequestLink(origin: string): string {
  return `${origin}${ROUTES.SETTINGS_ORGANIZATION}#${COPILOT_SETTINGS_ANCHOR}`;
}

/** The step the dashboard puts first on the turn of a question sent once Copilot was turned on for it. */
export function getCopilotEnabledStep(organizationName: string): CopilotStepEventData {
  return { id: 'copilot-enabled', label: `Copilot enabled for ${organizationName}`, elapsedMs: 0 };
}

/** The released question as it was sent: its text, and the thread's newest message before it, if any. */
export type CopilotOptInTurn = { text: string; afterMessageId?: string };

/**
 * The id of the user message that carried the released question, to show the "Copilot enabled" step on its turn. It
 * is the first one with its text after the message the thread ended on when it was sent, so older history loaded
 * later or the same question asked again does not take the step. None in another conversation.
 */
export function findOptInTurnPromptId(
  messages: readonly AgentMessage[],
  { text, afterMessageId }: CopilotOptInTurn
): string | undefined {
  const start = afterMessageId ? messages.findIndex((message) => message.id === afterMessageId) + 1 : 0;
  if (afterMessageId && start === 0) return undefined;

  return messages.slice(start).find((message) => message.role === 'user' && getUserMessageText(message) === text)?.id;
}
