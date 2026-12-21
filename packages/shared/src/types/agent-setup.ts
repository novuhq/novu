/**
 * The steps of the agent setup (onboarding 3.0), in the order the agent does them. The CLI guides the agent through
 * them and the dashboard shows the same list.
 */
export enum AgentSetupStepEnum {
  SIGNED_IN = 'signed-in',
  EVENTS_FOUND = 'events-found',
  WORKFLOWS_CREATED = 'workflows-created',
  INBOX_ADDED = 'inbox-added',
  INBOX_LOADED = 'inbox-loaded',
  FIRST_NOTIFICATION = 'first-notification',
}

export const AGENT_SETUP_STEPS: readonly AgentSetupStepEnum[] = [
  AgentSetupStepEnum.SIGNED_IN,
  AgentSetupStepEnum.EVENTS_FOUND,
  AgentSetupStepEnum.WORKFLOWS_CREATED,
  AgentSetupStepEnum.INBOX_ADDED,
  AgentSetupStepEnum.INBOX_LOADED,
  AgentSetupStepEnum.FIRST_NOTIFICATION,
];

/**
 * The steps only the agent can tell Novu about: they happen in the agent's session or in the user's code. Novu reads
 * the other steps from its own data (the workflows, the Inbox connection, the messages).
 */
export const AGENT_REPORTED_SETUP_STEPS: readonly AgentSetupStepEnum[] = [
  AgentSetupStepEnum.SIGNED_IN,
  AgentSetupStepEnum.EVENTS_FOUND,
  AgentSetupStepEnum.INBOX_ADDED,
];

export const AGENT_SETUP_NOTE_MAX_LENGTH = 500;

export type AgentSetupStepStatus = 'completed' | 'pending';

export type AgentSetupStepProgress = {
  id: AgentSetupStepEnum;
  status: AgentSetupStepStatus;
  /** ISO time. Absent for a pending step, and for a completed step whose time Novu does not know. */
  completedAt?: string;
  /** What the agent said about the step, for example the events it found. */
  note?: string;
};

export type AgentSetupWorkflow = { workflowId: string; name: string };

export type AgentSetupProgress = {
  steps: AgentSetupStepProgress[];
  /** The first step that is not completed. Absent when the setup is complete. */
  currentStep?: AgentSetupStepEnum;
  /** The workflows of the environment, newest first, without Novu's demo workflow. */
  workflows: AgentSetupWorkflow[];
  /** ISO time of the last thing the agent did: its last report or its newest workflow. */
  lastActivityAt?: string;
};
