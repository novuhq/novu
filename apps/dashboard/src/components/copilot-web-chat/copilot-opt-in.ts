import type { AgentMessage } from '@novu/js';
import { type CopilotStepEventData, type CopilotSwitches, resolveCopilotSettings } from '@novu/shared';
import { COPILOT_SETTINGS_ANCHOR } from '@/components/settings/copilot-settings-utils';
import { ROUTES } from '@/utils/routes';
import { type CopilotPageContext, getUserMessageText } from './copilot-web-chat-utils';

/**
 * What the organization's Copilot switch does to one Copilot. `none`: it runs. `opt-in`: a page or the workflow editor
 * while an admin has Copilot turned off takes questions but holds them, and asks to turn Copilot on. `pending`: it waits
 * for the settings to know which. `cloud-only`: self-hosted Novu, where it can't run at all and says why.
 */
export type CopilotOffState = 'none' | 'opt-in' | 'pending' | 'cloud-only';

/**
 * The workflow editor waits for the opt-in like every page. Its previous Copilot doesn't read the switch, so an
 * organization still on that one keeps it.
 *
 * A Copilot whose settings failed to load runs: read as off, an organization that has Copilot on would show its members
 * the card and ask its admins to turn it on again, and the agent checks the switch on every turn anyway.
 */
export function getCopilotOffState({
  isCloudOnly,
  settings,
}: {
  isCloudOnly: boolean;
  /** The read of the organization's Copilot settings; `data` stays from the last read when reading again fails. */
  settings: { data?: Partial<CopilotSwitches>; isLoading: boolean; isError: boolean };
}): CopilotOffState {
  if (isCloudOnly) return 'cloud-only';
  if (settings.isLoading) return 'pending';
  if (!settings.data && settings.isError) return 'none';

  return resolveCopilotSettings(settings.data).dashboardEnabled ? 'none' : 'opt-in';
}

/**
 * Where the newest question asked while Copilot is off stands: under the card (`asking`), released to be sent once
 * the chat connects because an admin approved turning Copilot on from the card (`released`), or handed to the chat,
 * which shows it once its session answers (`sending`).
 */
export type CopilotHeldQuestionStatus = 'asking' | 'released' | 'sending';

/** The questions a member asked on a page while Copilot was off, none of them sent. */
export type CopilotOptInThread = {
  /** Shown as the member's messages, oldest first. */
  questions: string[];
  /** The newest question's status while it is held; none after "Not now". */
  held?: CopilotHeldQuestionStatus;
  /** The page the newest question was asked on: it is sent about what was open then, not the page open when it goes out. */
  context?: CopilotPageContext;
};

export const EMPTY_OPT_IN_THREAD: CopilotOptInThread = { questions: [] };

/** Copilot was turned on for it, so it is no longer the member's to drop or follow with another question. */
function isOnItsWay(held: CopilotHeldQuestionStatus | undefined): boolean {
  return held === 'released' || held === 'sending';
}

/** Holds the question under the card. The composer is locked once Copilot was turned on for the last one. */
export function askWhileOff(
  thread: CopilotOptInThread,
  text: string,
  context?: CopilotPageContext
): CopilotOptInThread {
  const question = text.trim();
  if (!question || isOnItsWay(thread.held)) return thread;

  return { questions: [...thread.questions, question], held: 'asking', context };
}

/** "Not now": the card closes and the question stays unanswered. */
export function dismissHeldQuestion(thread: CopilotOptInThread): CopilotOptInThread {
  return thread.held === 'asking' ? { questions: thread.questions, held: undefined } : thread;
}

/**
 * An admin approved turning Copilot on from the card: the held question goes out once the save landed and the chat has
 * connected, which it can't before the settings read as on.
 */
export function releaseHeldQuestion(thread: CopilotOptInThread): CopilotOptInThread {
  return thread.held === 'asking' ? { ...thread, held: 'released' } : thread;
}

/** The save that turns Copilot on failed: the question is held under the card again, unless the chat already has it. */
export function holdAgain(thread: CopilotOptInThread): CopilotOptInThread {
  return thread.held === 'released' ? { ...thread, held: 'asking' } : thread;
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
 * A question is only ever released by an admin approving to turn Copilot on from its card. One still under the card
 * when Copilot turns on elsewhere (another admin, another tab) goes back to the composer too: the card is gone, and
 * nobody chose to send it.
 */
export function getHeldQuestionAction({
  thread,
  offState,
  isReady,
  isConnectFailed,
}: {
  thread: CopilotOptInThread;
  offState: CopilotOffState;
  isReady: boolean;
  isConnectFailed: boolean;
}): 'wait' | 'send' | 'restore' {
  if (thread.held === 'asking') return offState === 'none' ? 'restore' : 'wait';
  if (thread.held !== 'released') return 'wait';
  if (isReady) return 'send';

  return isConnectFailed ? 'restore' : 'wait';
}

/** The composer text once a held question comes back to it: the question, then anything typed meanwhile. */
export function getRestoredDraft(draft: string, question: string): string {
  return draft.trim() ? `${question}\n\n${draft}` : question;
}

/**
 * The held questions and the card take the conversation's place on a page while Copilot is off. A question an admin
 * approved turning Copilot on for stays until the chat has it, which the chat shows once its session answers.
 */
export function isOptInViewShown({
  offState,
  thread,
}: {
  offState: CopilotOffState;
  thread: CopilotOptInThread;
}): boolean {
  if (offState === 'opt-in') return true;
  if (offState !== 'none') return false;

  return isOnItsWay(thread.held);
}

const CHOOSE_AN_OPTION = 'Choose an option above to continue';

/** Admins answer the card before asking more; members can only ask, so their composer stays open. */
export function getOptInComposerLock({ thread, canChange }: { thread: CopilotOptInThread; canChange: boolean }): {
  isLocked: boolean;
  placeholder?: string;
} {
  if (isOnItsWay(thread.held)) return { isLocked: true };
  if (canChange && thread.held === 'asking') return { isLocked: true, placeholder: CHOOSE_AN_OPTION };

  return { isLocked: false };
}

/**
 * What the workflow editor's empty Copilot says while Copilot is off, before the first question; admins can enable it
 * from there. Members who chatted with the previous Copilot are told it changed; everyone else only learns it's off.
 */
export function getCopilotOffNotice({
  organizationName,
  canChange,
  hasUsedPreviousCopilot,
}: {
  organizationName: string;
  canChange: boolean;
  hasUsedPreviousCopilot: boolean;
}): { title?: string; body: string } {
  const body = canChange
    ? `Copilot is off for ${organizationName}. Enable it once for everyone in ${organizationName}.`
    : `Copilot is off for ${organizationName}. An Admin or Owner can enable it for everyone.`;

  return hasUsedPreviousCopilot ? { title: 'Novu Copilot has a new experience', body } : { body };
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
