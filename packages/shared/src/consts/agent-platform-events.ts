import { AgentPlatformEnum } from '../types/agent';

/** Forwards every platform event Novu does not handle. Must be the only entry when used. */
export const AGENT_PLATFORM_EVENTS_WILDCARD = '*';

export const AGENT_PLATFORM_EVENTS_MAX_ENTRIES = 50;

export const AGENT_PLATFORM_EVENT_TYPE_MAX_LENGTH = 100;

/** Platforms whose inbound events can be forwarded to `onPlatformEvent` today. */
export const AGENT_PLATFORM_EVENTS_SUPPORTED_PLATFORMS: ReadonlySet<AgentPlatformEnum> = new Set([
  AgentPlatformEnum.SLACK,
]);

/**
 * Event types Novu turns into its own agent events (`onMessage`, `onReaction`, …) or answers itself.
 * They are never forwarded, so one event never fires two handlers.
 */
export const AGENT_PLATFORM_EVENTS_NOVU_HANDLED: Readonly<Partial<Record<AgentPlatformEnum, readonly string[]>>> = {
  [AgentPlatformEnum.SLACK]: [
    'message',
    'app_mention',
    'reaction_added',
    'reaction_removed',
    'app_home_opened',
    'app_uninstalled',
    'assistant_thread_started',
    'assistant_thread_context_changed',
    'agent_session_stopped',
    'agent_session_title_changed',
    'app_context_changed',
    'url_verification',
  ],
};

/** Suggestions shown in the dashboard. Any other event type the platform sends is accepted too. */
export const AGENT_PLATFORM_EVENTS_SUGGESTIONS: Readonly<Partial<Record<AgentPlatformEnum, readonly string[]>>> = {
  [AgentPlatformEnum.SLACK]: [
    'link_shared',
    'block_actions',
    'shortcut',
    'message_action',
    'view_submission',
    'view_closed',
    'slash_command',
    'channel_created',
    'channel_archive',
    'channel_rename',
    'member_joined_channel',
    'member_left_channel',
    'team_join',
    'pin_added',
    'pin_removed',
    'star_added',
    'file_shared',
    'user_change',
  ],
};

export function isAgentPlatformEventNovuHandled(platform: string, type: string): boolean {
  return AGENT_PLATFORM_EVENTS_NOVU_HANDLED[platform as AgentPlatformEnum]?.includes(type) ?? false;
}

/** Whether an event of `type` is on the allowlist, honoring the wildcard and Novu's own events. */
export function isAgentPlatformEventForwarded(
  platform: string,
  forward: readonly string[] | undefined,
  type: string
): boolean {
  if (!forward?.length || isAgentPlatformEventNovuHandled(platform, type)) {
    return false;
  }

  return forward.includes(AGENT_PLATFORM_EVENTS_WILDCARD) || forward.includes(type);
}

/** Validation problems with an allowlist, as messages. Empty means valid. */
export function validateAgentPlatformEventsForward(platform: string, forward: readonly string[]): string[] {
  const problems: string[] = [];

  if (forward.length > AGENT_PLATFORM_EVENTS_MAX_ENTRIES) {
    problems.push(`At most ${AGENT_PLATFORM_EVENTS_MAX_ENTRIES} event types can be forwarded.`);
  }

  if (forward.includes(AGENT_PLATFORM_EVENTS_WILDCARD) && forward.length > 1) {
    problems.push(`"${AGENT_PLATFORM_EVENTS_WILDCARD}" must be the only entry.`);
  }

  for (const type of forward) {
    if (!type.trim() || type.length > AGENT_PLATFORM_EVENT_TYPE_MAX_LENGTH || /\s/.test(type)) {
      problems.push(`"${type}" is not a valid event type.`);
    } else if (isAgentPlatformEventNovuHandled(platform, type)) {
      problems.push(`"${type}" is handled by Novu and cannot be forwarded.`);
    }
  }

  return problems;
}

/**
 * Bot scopes the platform's install must grant before it sends an event type, and that handling it needs (Slack sends
 * `link_shared` only with `links:read`, and `chat.unfurl` needs `links:write`). Requested on install for the event
 * types an integration forwards by name; the wildcard requests none, since the app may not declare them.
 */
export const AGENT_PLATFORM_EVENT_SCOPES: Readonly<
  Partial<Record<AgentPlatformEnum, Readonly<Record<string, readonly string[]>>>>
> = {
  [AgentPlatformEnum.SLACK]: {
    link_shared: ['links:read', 'links:write'],
    slash_command: ['commands'],
    shortcut: ['commands'],
    message_action: ['commands'],
    pin_added: ['pins:read'],
    pin_removed: ['pins:read'],
    star_added: ['stars:read'],
    star_removed: ['stars:read'],
  },
};

/** The extra install scopes for the event types an integration forwards, without duplicates. */
export function agentPlatformEventScopes(platform: string, forward: readonly string[] | undefined): string[] {
  const byType = AGENT_PLATFORM_EVENT_SCOPES[platform as AgentPlatformEnum];
  if (!byType || !forward?.length) {
    return [];
  }

  return [...new Set(forward.flatMap((type) => (Object.hasOwn(byType, type) ? (byType[type] ?? []) : [])))];
}
