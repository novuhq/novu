/** A platform event as extracted from one inbound webhook, before Novu stamps its own fields on it. */
export interface ExtractedPlatformEvent {
  /** The platform's own id for the event; the dedupe key. */
  id: string;
  /** The platform-native type the allowlist matches (`link_shared`, `block_actions`, `slash_command`). */
  type: string;
  payload: Record<string, unknown>;
  workspaceId?: string;
  /** The platform user who caused the event (Slack `U…`), resolved to a subscriber before delivery. */
  platformUserId?: string;
}

type SlackBody = Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Parses a verified Slack request body: JSON for the Events API, form fields for interactions and slash commands. */
export function parseSlackBody(raw: string): SlackBody | undefined {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }

  if (trimmed.startsWith('{')) {
    try {
      return asRecord(JSON.parse(trimmed));
    } catch {
      return undefined;
    }
  }

  return Object.fromEntries(new URLSearchParams(trimmed));
}

/** Slack names the acting user `user` (an id, or a user object in `team_join` and `user_change`) or `user_id`. */
function userOf(record: Record<string, unknown> | undefined): string | undefined {
  return asString(record?.user) ?? asString(asRecord(record?.user)?.id) ?? asString(record?.user_id);
}

function withUser(event: ExtractedPlatformEvent, platformUserId: string | undefined): ExtractedPlatformEvent {
  return platformUserId ? { ...event, platformUserId } : event;
}

/** The workspace whose installation an Events API request was sent for. */
function installedWorkspaceOf(body: unknown): string | undefined {
  const record = asRecord(body);
  const authorizations = Array.isArray(record?.authorizations) ? record.authorizations : [];

  return asString(asRecord(authorizations[0])?.team_id) ?? asString(record?.team_id);
}

/** The app and workspace installation a Slack webhook was sent to. */
export interface SlackWebhookReceiver {
  appId?: string;
  workspaceId?: string;
}

export function slackWebhookReceiver(body: unknown): SlackWebhookReceiver {
  return { appId: asString(asRecord(body)?.api_app_id), workspaceId: installedWorkspaceOf(body) };
}

/** The app that posted a Slack bot message, when Slack says. */
export function slackPostingAppId(raw: unknown): string | undefined {
  const message = asRecord(raw);

  return asString(message?.app_id) ?? asString(asRecord(message?.bot_profile)?.app_id);
}

/** Reads a Slack `message` event out of the Chat SDK's raw message, or `null` when it is not one. */
export function extractSlackChannelMessage(
  raw: unknown
): { channelType: string; event: ExtractedPlatformEvent } | null {
  const message = asRecord(raw);
  const channelType = asString(message?.channel_type);
  const channel = asString(message?.channel);
  const ts = asString(message?.ts);
  if (!message || message.type !== 'message' || !channelType || !channel || !ts) {
    return null;
  }

  // The SDK drops the request's `event_id`; channel and timestamp identify a Slack message just as well.
  return {
    channelType,
    event: withUser({ id: `message:${channel}:${ts}`, type: 'message', payload: message }, userOf(message)),
  };
}

function fromEventCallback(body: SlackBody): ExtractedPlatformEvent | null {
  const event = asRecord(body.event);
  const type = asString(event?.type);
  const id = asString(body.event_id);
  if (!event || !type || !id) {
    return null;
  }

  const workspaceId = installedWorkspaceOf(body);

  return withUser({ id, type, payload: event, ...(workspaceId ? { workspaceId } : {}) }, userOf(event));
}

/**
 * Novu's own message buttons go to `onAction`. Only buttons Novu never renders are platform events: those in an
 * app unfurl and those in a modal the customer opened.
 */
function isForeignBlockAction(payload: SlackBody): boolean {
  const container = asRecord(payload.container);

  return container?.is_app_unfurl === true || container?.type === 'view';
}

function fromInteraction(payloadJson: string): ExtractedPlatformEvent | null {
  let payload: SlackBody | undefined;
  try {
    payload = asRecord(JSON.parse(payloadJson));
  } catch {
    return null;
  }

  const type = asString(payload?.type);
  if (!payload || !type) {
    return null;
  }

  if (type === 'block_actions' && !isForeignBlockAction(payload)) {
    return null;
  }

  const view = asRecord(payload.view);
  const actions = Array.isArray(payload.actions) ? payload.actions : [];
  const id =
    asString(payload.trigger_id) ??
    asString(asRecord(actions[0])?.action_ts) ??
    (view ? `${asString(view.id) ?? ''}:${asString(view.hash) ?? ''}` : undefined);
  if (!id) {
    return null;
  }

  const workspaceId = asString(asRecord(payload.team)?.id) ?? asString(asRecord(payload.user)?.team_id);

  return withUser({ id: `${type}:${id}`, type, payload, ...(workspaceId ? { workspaceId } : {}) }, userOf(payload));
}

function fromSlashCommand(body: SlackBody): ExtractedPlatformEvent | null {
  const id = asString(body.trigger_id);
  if (!id) {
    return null;
  }

  const workspaceId = asString(body.team_id);

  return withUser(
    { id: `slash_command:${id}`, type: 'slash_command', payload: body, ...(workspaceId ? { workspaceId } : {}) },
    userOf(body)
  );
}

/**
 * Reads the one platform event a Slack webhook carries, or `null` when it is not one Novu forwards
 * (URL verification, Novu's own buttons, or an unrecognized shape). Whether its type is on the
 * allowlist is decided by the caller.
 */
export function extractSlackPlatformEvent(body: unknown): ExtractedPlatformEvent | null {
  const record = asRecord(body);
  if (!record) {
    return null;
  }

  if (record.type === 'event_callback') {
    return fromEventCallback(record);
  }

  const interaction = asString(record.payload);
  if (interaction) {
    return fromInteraction(interaction);
  }

  if (asString(record.command)) {
    return fromSlashCommand(record);
  }

  return null;
}
