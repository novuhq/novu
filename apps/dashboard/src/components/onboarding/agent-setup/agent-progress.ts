import { type AgentSetupProgress, AgentSetupStepEnum, type AgentSetupStepProgress } from '@novu/shared';

/** The steps the agent does in the user's project. The steps after them happen in the user's running app. */
export const AGENT_INSTALL_STEPS: readonly AgentSetupStepEnum[] = [
  AgentSetupStepEnum.SIGNED_IN,
  AgentSetupStepEnum.EVENTS_FOUND,
  AgentSetupStepEnum.WORKFLOWS_CREATED,
  AgentSetupStepEnum.INBOX_ADDED,
];

/** `stalled` is the current step when the agent has not reported for a while. */
export type AgentProgressRowStatus = 'completed' | 'current' | 'stalled' | 'pending';

export type AgentProgressRow = {
  id: AgentSetupStepEnum;
  status: AgentProgressRowStatus;
  title: string;
  /** `m:ss` from the start of the setup to the end of the step. Absent when Novu does not know the time. */
  elapsed?: string;
  /** Plain lines the row shows when it is open: what the agent said about the step. Never the user's code. */
  details: string[];
  /** What the user can do about the row, shown next to its title. Only the stalled row has one. */
  hint?: string;
};

type RowContext = {
  /** `Acme · Development`: where the agent signed in. */
  workspace?: string;
  /** ISO time the user opened the setup screen. Used when it is before the first step. */
  startedAt?: string;
  /** ISO time the agent was found stalled, from `findAgentStalledAt`. The current row then says so. */
  stalledAt?: string;
  /** `Grok Build`: the agent the stalled row sends the user to. Absent when Novu does not know the agent. */
  agentLabel?: string;
};

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** The agent reports the events it chose as one line, separated by commas. */
export function parseEventNames(note: string | undefined): string[] {
  return (note ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

const MAX_ELAPSED_SECONDS = 60 * 60;

export function formatElapsed(fromIso: string | undefined, toIso: string | undefined): string | undefined {
  if (!fromIso || !toIso) return undefined;

  const seconds = Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000);

  // A setup takes minutes. A longer time means the step was not part of this setup, as with a workflow the
  // organization already had, so no time is shown.
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_ELAPSED_SECONDS) return undefined;

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The setup starts when the user opens the screen, or with the first step when that time is unknown or later. */
export function findSetupStart(steps: AgentSetupStepProgress[], startedAt?: string): string | undefined {
  // The agent's own reports mark the setup. The time of the workflows step is that of the oldest workflow, which
  // can be from long before the setup.
  const reported = steps.filter((step) => step.id !== AgentSetupStepEnum.WORKFLOWS_CREATED);
  const times = (reported.some((step) => step.completedAt) ? reported : steps).flatMap((step) =>
    step.completedAt ? [step.completedAt] : []
  );
  const firstStepAt = times.sort((a, b) => Date.parse(a) - Date.parse(b))[0];

  if (!firstStepAt) return undefined;

  const isStartUsable =
    startedAt &&
    Date.parse(startedAt) <= Date.parse(firstStepAt) &&
    Date.parse(firstStepAt) - Date.parse(startedAt) <= MAX_ELAPSED_SECONDS * 1000;

  return isStartUsable ? startedAt : firstStepAt;
}

function rowTitle(step: AgentSetupStepProgress, progress: AgentSetupProgress, context: RowContext): string {
  const isCompleted = step.status === 'completed';

  switch (step.id) {
    case AgentSetupStepEnum.SIGNED_IN:
      if (!isCompleted) return 'Sign in to Novu';

      return context.workspace ? `Signed in to ${context.workspace}` : 'Signed in to Novu';
    case AgentSetupStepEnum.EVENTS_FOUND: {
      if (!isCompleted) return 'Find events worth a notification';

      const count = parseEventNames(step.note).length;

      return count > 0 ? `Found ${plural(count, 'event')} worth a notification` : 'Found events worth a notification';
    }
    case AgentSetupStepEnum.WORKFLOWS_CREATED:
      if (!isCompleted) return 'Create workflows';

      return `Created ${plural(progress.workflows.length, 'workflow')}`;
    case AgentSetupStepEnum.INBOX_ADDED:
      return isCompleted ? 'Added <Inbox /> to your app' : 'Add <Inbox /> to your app';
    default:
      return step.id;
  }
}

function rowDetails(step: AgentSetupStepProgress): string[] {
  if (step.status !== 'completed') return [];
  if (step.id === AgentSetupStepEnum.EVENTS_FOUND) return parseEventNames(step.note);
  // The workflows row shows the workflows themselves, not a note.
  if (step.id === AgentSetupStepEnum.WORKFLOWS_CREATED) return [];

  return step.note ? [step.note] : [];
}

/** How long the agent can go without a report before the screen says it has stalled. The texts say `2 minutes`. */
export const AGENT_STALL_AFTER_MS = 2 * 60 * 1000;

const STALLED_ROW_TITLE = 'No update for 2 min';

/**
 * ISO time at which the agent counts as stalled: 2 minutes after the last thing it did. Absent when the agent has
 * not connected, when Novu does not know its last activity, and when it has done its four steps: the next thing is
 * then the user's running app, not a report.
 */
export function findAgentStalledAt(progress: AgentSetupProgress | undefined): string | undefined {
  if (!progress?.lastActivityAt || !isAgentConnected(progress) || isAgentInstallComplete(progress)) return undefined;

  const lastActivityAt = Date.parse(progress.lastActivityAt);

  return Number.isFinite(lastActivityAt) ? new Date(lastActivityAt + AGENT_STALL_AFTER_MS).toISOString() : undefined;
}

/** The four rows of the progress card. They are always all there, so the card does not change height as steps end. */
export function buildAgentProgressRows(progress: AgentSetupProgress, context: RowContext = {}): AgentProgressRow[] {
  const steps = AGENT_INSTALL_STEPS.flatMap((id) => progress.steps.find((step) => step.id === id) ?? []);
  const start = findSetupStart(steps, context.startedAt);
  const currentId = steps.find((step) => step.status === 'pending')?.id;

  return steps.map((step) => {
    // The stalled row takes the place of the current one, so the card keeps its four rows and its height.
    if (step.id === currentId && context.stalledAt) {
      return {
        id: step.id,
        status: 'stalled',
        title: STALLED_ROW_TITLE,
        elapsed: formatElapsed(start, context.stalledAt),
        details: [],
        hint: `Check ${context.agentLabel ?? 'your agent'}, or copy the prompt again`,
      };
    }

    return {
      id: step.id,
      status: step.status === 'completed' ? 'completed' : step.id === currentId ? 'current' : 'pending',
      title: rowTitle(step, progress, context),
      elapsed: step.status === 'completed' ? formatElapsed(start, step.completedAt) : undefined,
      details: rowDetails(step),
    };
  });
}

/** The agent is connected when Novu has heard from it: it signed in. */
export function isAgentConnected(progress: AgentSetupProgress | undefined): boolean {
  return progress?.steps.find((step) => step.id === AgentSetupStepEnum.SIGNED_IN)?.status === 'completed';
}

/** True when the agent has done its four steps and the next thing is the user's running app. */
export function isAgentInstallComplete(progress: AgentSetupProgress | undefined): boolean {
  if (!progress) return false;

  return AGENT_INSTALL_STEPS.every((id) => progress.steps.find((step) => step.id === id)?.status === 'completed');
}
