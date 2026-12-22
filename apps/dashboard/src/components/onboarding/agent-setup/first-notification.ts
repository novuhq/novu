import { StepTypeEnum } from '@novu/shared';
import type { AgentSetupWorkflowPreview } from '@/hooks/use-agent-setup-progress';

/** Shown in the command where Novu does not know the subscriber of the user's app. */
export const SUBSCRIBER_ID_PLACEHOLDER = '<subscriber-id>';

const KEY_MASK = '••••••••';
const VISIBLE_KEY_CHARACTERS = 4;

/** The key as the screen shows it: its last characters only. The whole key goes to the clipboard, never to the page. */
export function maskApiKey(key: string): string {
  return `${KEY_MASK}${key.slice(-VISIBLE_KEY_CHARACTERS)}`;
}

/**
 * The workflow the first notification is sent with. The list is newest first, and the preview shows the first one
 * the agent created, so that one is sent when it has an In-App step. Without an In-App step nothing reaches the
 * Inbox, so the oldest workflow that has one is sent instead.
 */
export function pickWorkflowToSend<T extends Pick<AgentSetupWorkflowPreview, 'stepTypes'>>(
  workflows: T[]
): T | undefined {
  const oldestFirst = [...workflows].reverse();

  return oldestFirst.find((workflow) => workflow.stepTypes.includes(StepTypeEnum.IN_APP)) ?? oldestFirst[0];
}

/** `http://localhost:3000` is shown as `localhost:3000`. */
export function formatAppHost(origin: string | undefined): string | undefined {
  if (!origin) return undefined;

  try {
    return new URL(origin).host || undefined;
  } catch {
    return undefined;
  }
}

type TriggerCommandInput = {
  apiHost: string;
  /** The Development secret key, or its masked form for the screen. */
  apiKey: string;
  workflowId: string;
  subscriberId?: string;
  payload?: Record<string, unknown>;
};

// A single quote would end the shell string the JSON body is in.
function escapeForSingleQuotes(text: string): string {
  return text.replace(/'/g, `'\\''`);
}

/** The curl command that sends the workflow once to the subscriber of the user's app. */
export function buildTriggerCommand({ apiHost, apiKey, workflowId, subscriberId, payload }: TriggerCommandInput) {
  const body = JSON.stringify(
    {
      name: workflowId,
      to: { subscriberId: subscriberId ?? SUBSCRIBER_ID_PLACEHOLDER },
      payload: payload ?? {},
    },
    null,
    2
  );

  return [
    `curl -X POST '${apiHost.replace(/\/$/, '')}/v1/events/trigger' \\`,
    `-H 'Authorization: ApiKey ${apiKey}' \\`,
    `-H 'Content-Type: application/json' \\`,
    `-d '${escapeForSingleQuotes(body)}'`,
  ].join('\n');
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'} ago`;
}

/** `just now`, `5 minutes ago`: how long ago the notification was delivered. */
export function formatDeliveredAgo(deliveredAt: string, now: number): string {
  const elapsed = now - Date.parse(deliveredAt);

  if (!Number.isFinite(elapsed) || elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return plural(Math.floor(elapsed / MINUTE_MS), 'minute');
  if (elapsed < DAY_MS) return plural(Math.floor(elapsed / HOUR_MS), 'hour');

  return plural(Math.floor(elapsed / DAY_MS), 'day');
}
