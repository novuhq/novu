/**
 * The activation funnel of the agent setup onboarding, as Mixpanel events. Each event is sent once per organization,
 * and carries `setupPath` and, when the user opened the prompt in a coding agent, `codingAgent`.
 *
 * Setup Prompt Copied → Agent Signed In → Workflows Created → Inbox Loaded → First Notification Delivered
 *
 * Manual setup has no prompt, agent or workflows of its own: its funnel is the last two events.
 */
export const AGENT_SETUP_FUNNEL_EVENTS = {
  PROMPT_COPIED: 'Setup Prompt Copied - [Onboarding]',
  AGENT_SIGNED_IN: 'Agent Signed In - [Onboarding]',
  WORKFLOWS_CREATED: 'Workflows Created - [Onboarding]',
  INBOX_LOADED: 'Inbox Loaded - [Onboarding]',
  FIRST_NOTIFICATION_DELIVERED: 'First Notification Delivered - [Onboarding]',
} as const;

export type AgentSetupFunnelEvent = (typeof AGENT_SETUP_FUNNEL_EVENTS)[keyof typeof AGENT_SETUP_FUNNEL_EVENTS];

/**
 * How the user started the setup. `dashboard-prompt`: the dashboard opened the prompt in a coding agent.
 * `copied-prompt`: the user copied the prompt and pasted it. `manual`: the user followed the steps by hand.
 */
export const AGENT_SETUP_PATHS = ['dashboard-prompt', 'copied-prompt', 'manual'] as const;

export type AgentSetupPath = (typeof AGENT_SETUP_PATHS)[number];

/** The path of a setup that did not start in the dashboard, for example from the prompt on the website. */
export const AGENT_SETUP_PATH_UNKNOWN = 'unknown';

/** A coding agent is named by its id in the dashboard, for example `claude-code`. */
export const AGENT_SETUP_CODING_AGENT_PATTERN = /^[a-z0-9-]{1,40}$/;
