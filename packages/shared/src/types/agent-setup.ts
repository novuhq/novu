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

/** The appearance variables of `<Inbox />` that the app reports: its colors, font size and corner radius. */
export const INBOX_THEME_VARIABLES = [
  'colorBackground',
  'colorForeground',
  'colorPrimary',
  'colorPrimaryForeground',
  'colorSecondary',
  'colorSecondaryForeground',
  'colorCounter',
  'colorCounterForeground',
  'colorNeutral',
  'colorShadow',
  'colorRing',
  'colorStripes',
  'colorSeverityHigh',
  'colorSeverityMedium',
  'colorSeverityLow',
  'fontSize',
  'borderRadius',
] as const;

export type InboxThemeVariable = (typeof INBOX_THEME_VARIABLES)[number];

export const INBOX_THEME_VALUE_MAX_LENGTH = 100;
export const INBOX_THEME_FONT_FAMILY_MAX_LENGTH = 200;

/**
 * What a theme value can hold: a color, a size or a list of font names. The dashboard puts these values in a style
 * sheet, so a value cannot close a rule or open a new one.
 */
export const INBOX_THEME_VALUE_PATTERN = /^[\w#%(),.\s/+'"-]+$/;

/** How long after the Inbox first connects its app is asked for the theme, and a reported theme is saved. */
export const INBOX_THEME_REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * How the Inbox of the user's app looks, as far as its `appearance` says it in plain values. Styles set by class
 * names, by element style objects or by custom renderers are not part of it.
 */
export type InboxTheme = {
  /** The variables the app set, with those of its base themes. A variable the app left at its default is absent. */
  variables?: Partial<Record<InboxThemeVariable, string>>;
  /** The font family the Inbox inherits from the page. */
  fontFamily?: string;
};

function cleanThemeValue(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;

  const trimmed = value.trim();

  return trimmed && trimmed.length <= maxLength && INBOX_THEME_VALUE_PATTERN.test(trimmed) ? trimmed : undefined;
}

/**
 * The theme an app sent, with only the values Novu keeps. An unknown variable or a value that is not a plain CSS
 * value is left out: a newer or a wrong client does not fail the request. Without any value left there is no theme.
 */
export function sanitizeInboxTheme(input: unknown): InboxTheme | undefined {
  if (!input || typeof input !== 'object') return undefined;

  const { variables: rawVariables, fontFamily: rawFontFamily } = input as Record<string, unknown>;
  const source = rawVariables && typeof rawVariables === 'object' ? (rawVariables as Record<string, unknown>) : {};
  const variables: Partial<Record<InboxThemeVariable, string>> = {};

  for (const name of INBOX_THEME_VARIABLES) {
    const value = cleanThemeValue(source[name], INBOX_THEME_VALUE_MAX_LENGTH);
    if (value) variables[name] = value;
  }

  const fontFamily = cleanThemeValue(rawFontFamily, INBOX_THEME_FONT_FAMILY_MAX_LENGTH);
  const hasVariables = Object.keys(variables).length > 0;

  if (!hasVariables && !fontFamily) return undefined;

  return { ...(hasVariables ? { variables } : {}), ...(fontFamily ? { fontFamily } : {}) };
}

/** The app whose Inbox connected: who the first notification goes to. */
export type AgentSetupInbox = {
  /** The subscriber id the app gave `<Inbox />`, or the newest subscriber when Novu did not record it. */
  subscriberId?: string;
  /** The origin of the app, for example `http://localhost:3000`. Absent when Novu did not record it. */
  origin?: string;
  /**
   * The context the app gave `<Inbox />`, by type, for example `{ tenant: 'acme' }`. That Inbox shows only
   * notifications sent with the same context. Absent when the app gave none.
   */
  context?: Record<string, string>;
  /** Absent until the app reports it. An app with an older `@novu/js` never does. */
  theme?: InboxTheme;
};

/** The first notification that reached the Inbox. */
export type AgentSetupFirstNotification = {
  /** The trigger identifier of the workflow that sent it. */
  workflowId?: string;
  subject?: string;
  body?: string;
  /** ISO time. */
  deliveredAt: string;
};

export type AgentSetupProgress = {
  steps: AgentSetupStepProgress[];
  /** The first step that is not completed. Absent when the setup is complete. */
  currentStep?: AgentSetupStepEnum;
  /** The workflows of the environment, newest first, without Novu's demo workflow. */
  workflows: AgentSetupWorkflow[];
  /** ISO time of the last thing the agent did: its last report or its newest workflow. */
  lastActivityAt?: string;
  /** Absent until the user's app loads the Inbox. */
  inbox?: AgentSetupInbox;
  /** Absent until a notification reaches the Inbox. */
  firstNotification?: AgentSetupFirstNotification;
};
