export const AGENT_WELCOME_MESSAGE_MAX_LENGTH = 2000;

/**
 * How a `behavior.welcomeMessage` update is stored: `null` turns the welcome off, blank text goes back to the
 * default (`undefined`, so the field is unset), anything else is saved trimmed.
 */
export function normalizeWelcomeMessage(value: string | null): string | null | undefined {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Text sent the first time someone opens the agent. `undefined` (never set) falls back to a default built
 * from the agent's name and description, so existing agents greet users without any setup; `null` is off.
 */
export function resolveWelcomeMessageText(params: {
  welcomeMessage?: string | null;
  agentName: string;
  agentDescription?: string;
}): string | null {
  if (params.welcomeMessage === null) {
    return null;
  }

  const custom = params.welcomeMessage?.trim();
  if (custom) {
    return custom;
  }

  return buildDefaultWelcomeMessage(params.agentName, params.agentDescription);
}

export function buildDefaultWelcomeMessage(agentName: string, agentDescription?: string): string {
  const intro = `Hi, I'm ${agentName.trim() || 'your assistant'}.`;
  const description = agentDescription?.trim();
  const body = description ? ` ${withTrailingPeriod(description)}` : '';

  return `${intro}${body} Send me a message to get started.`;
}

function withTrailingPeriod(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
