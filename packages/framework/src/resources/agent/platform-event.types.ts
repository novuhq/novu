/** Chat platforms an agent can be connected to. `onPlatformEvent` narrows `event` on this value. */
export type AgentPlatformName =
  | 'slack'
  | 'teams'
  | 'whatsapp'
  | 'telegram'
  | 'email'
  | 'sendblue'
  | 'photon_imessage'
  | 'web_chat';

/** Slack `link_shared`: someone posted a link on one of the app's unfurl domains. */
export interface SlackLinkSharedPayload {
  type: 'link_shared';
  /** Channel id, or `COMPOSER` while the user is still writing the message. */
  channel: string;
  user: string;
  message_ts: string;
  thread_ts?: string;
  /** Pass with `source` instead of `channel` + `ts` to `chat.unfurl` (required for composer previews). */
  unfurl_id?: string;
  source?: 'composer' | 'conversations_history';
  is_bot_user_member?: boolean;
  links: Array<{ domain: string; url: string }>;
  [key: string]: unknown;
}

/** Slack `block_actions` from a button in an app unfurl or in a modal (Novu's own buttons go to `onAction`). */
export interface SlackBlockActionsPayload {
  type: 'block_actions';
  trigger_id: string;
  user: { id: string; [key: string]: unknown };
  team?: { id: string; [key: string]: unknown };
  container: { type: string; is_app_unfurl?: boolean; app_unfurl_url?: string; [key: string]: unknown };
  actions: Array<{ action_id: string; block_id?: string; value?: string; [key: string]: unknown }>;
  response_url?: string;
  [key: string]: unknown;
}

/**
 * Slack `message` in a channel: one `onMessage` does not get, because it neither mentions the agent nor is in a thread
 * the agent follows. Forwarded when the integration lists `message.channels` (public) or `message.groups` (private).
 */
export interface SlackMessagePayload {
  type: 'message';
  channel: string;
  /** `channel` is a public channel, `group` a private one. */
  channel_type: 'channel' | 'group';
  /** The message's id in its channel. */
  ts: string;
  /** Set when the message is in a thread. Equal to `ts` on the message that started it. */
  thread_ts?: string;
  /** Not set on some bot messages. */
  user?: string;
  text?: string;
  /** Set when a bot or an integration posted the message. */
  bot_id?: string;
  subtype?: string;
  blocks?: Array<Record<string, unknown>>;
  files?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

/** Slack slash command form fields. */
export interface SlackSlashCommandPayload {
  command: string;
  text: string;
  user_id: string;
  channel_id: string;
  team_id: string;
  trigger_id: string;
  response_url: string;
  [key: string]: unknown;
}

/** No typed payloads (yet) for a platform. */
type NoTypedPayloads = Record<never, never>;

/** Event payloads Novu ships types for, per platform. Every other event type arrives as a plain record. */
export interface PlatformEventPayloads {
  slack: {
    link_shared: SlackLinkSharedPayload;
    message: SlackMessagePayload;
    block_actions: SlackBlockActionsPayload;
    slash_command: SlackSlashCommandPayload;
  };
  teams: NoTypedPayloads;
  whatsapp: NoTypedPayloads;
  telegram: NoTypedPayloads;
  email: NoTypedPayloads;
  sendblue: NoTypedPayloads;
  photon_imessage: NoTypedPayloads;
  web_chat: NoTypedPayloads;
}

/** A platform event as it travels from Novu to the bridge. */
export interface PlatformEventData {
  /** The platform's own event id (Slack `event_id`, or the interaction's `trigger_id`). */
  id: string;
  /**
   * The platform-native event type, matching the allowlist on the integration (`link_shared`). Channel messages are
   * `message` for both `message.channels` and `message.groups`, as Slack sends them.
   */
  type: string;
  /** The event itself, as the platform sent it. */
  payload: Record<string, unknown>;
  /** The workspace or tenant the event came from (Slack `team_id`), when the platform has one. */
  workspaceId?: string;
  /**
   * The Novu subscriber linked to the platform user who caused the event (the Slack user who shared the link,
   * clicked or ran the command). `null` when the event has no user or no subscriber is linked to them.
   */
  subscriberId: string | null;
  integrationIdentifier: string;
  /** When Novu received the event (ISO 8601). */
  receivedAt: string;
}

/**
 * A platform event Novu does not handle itself, forwarded because the integration lists its type.
 *
 * `is(type)` narrows `payload` to the typed shape for that event:
 * `if (platform === 'slack' && event.is('link_shared')) event.payload.links`.
 */
export interface PlatformEvent<
  TPayloads extends object = NoTypedPayloads,
  TType extends string = string,
  TPayload = Record<string, unknown>,
> extends Omit<PlatformEventData, 'type' | 'payload'> {
  type: TType;
  payload: TPayload;
  is<K extends Extract<keyof TPayloads, string>>(type: K): this is PlatformEvent<TPayloads, K, TPayloads[K]>;
  is(type: string): boolean;
}

export type PlatformApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface PlatformApiRequest {
  /** Defaults to `POST`. */
  method?: PlatformApiMethod;
  /** Path relative to the platform's API root, e.g. `/chat.unfurl` on Slack. Novu sets the host and the credentials. */
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  /**
   * The workspace to act in (Slack `team_id`). Defaults to the event's `workspaceId` inside `onPlatformEvent`;
   * needed outside a handler when the app is installed in several workspaces.
   */
  workspaceId?: string;
}

export interface PlatformApiResponse<TBody = unknown> {
  /** The platform's own HTTP status. */
  status: number;
  /** `content-type`, `retry-after` and rate-limit headers from the platform. */
  headers: Record<string, string>;
  /** The platform's response body, unchanged (parsed when it is JSON). */
  body: TBody;
}

/** Calls the platform's own API through Novu, which adds the integration's credentials. */
export interface PlatformApi {
  request<TBody = unknown>(request: PlatformApiRequest): Promise<PlatformApiResponse<TBody>>;
  /**
   * Method-style shortcut (Slack): `call('chat.unfurl', args)` posts `args` to `/chat.unfurl` and returns the body,
   * e.g. `{ ok: true }` or `{ ok: false, error: 'cannot_unfurl_url' }`. It does not throw on `ok: false`.
   */
  call<TBody = Record<string, unknown>>(method: string, args?: Record<string, unknown>): Promise<TBody>;
}

/** What a platform event handler can do. Platform events are not part of a conversation, so there is no reply. */
export interface PlatformEventContext {
  readonly agentId: string;
  readonly platform: AgentPlatformName;
  readonly integrationIdentifier: string;
  /** Bound to this event's integration and workspace. */
  readonly platformApi: PlatformApi;
  /**
   * Starts a conversation from this message (Slack `message` events). Novu calls `onMessage` with it right away, with
   * the same context as a message that mentioned the agent, and then with every later message in its thread, whatever
   * the reply policy, until `ctx.unsubscribe()`. Calling it again for the same message does nothing.
   *
   * Throws on any other event, on a message a bot wrote, and when Novu refuses.
   *
   * @example
   *   if (platform === 'slack' && event.is('message') && event.payload.channel === SUPPORT_CHANNEL) {
   *     await ctx.subscribe();
   *   }
   */
  subscribe(): Promise<void>;
}

/** The arguments of `onPlatformEvent`: checking `platform` narrows `event`. */
export type PlatformEventHandlerArgs = {
  [P in AgentPlatformName]: [platform: P, event: PlatformEvent<PlatformEventPayloads[P]>, ctx: PlatformEventContext];
}[AgentPlatformName];

/** The same, without the context: for handlers that only read the event. */
export type PlatformEventHandlerArgsWithoutContext = {
  [P in AgentPlatformName]: [platform: P, event: PlatformEvent<PlatformEventPayloads[P]>];
}[AgentPlatformName];

/**
 * `onPlatformEvent`. `ctx` is optional to declare: `(platform, event) => …` and `(platform, event, ctx) => …` both
 * type-check, and checking `platform` narrows `event` in either. (A single signature with an optional `ctx` would
 * make `ctx` possibly undefined in handlers that use it.)
 */
export type PlatformEventHandler =
  | ((...args: PlatformEventHandlerArgs) => void | Promise<void>)
  | ((...args: PlatformEventHandlerArgsWithoutContext) => void | Promise<void>);

/** Bridge request for `onPlatformEvent` (internal wire format). */
export interface AgentPlatformEventBridgeRequest {
  version: number;
  timestamp: string;
  deliveryId: string;
  event: 'onPlatformEvent';
  agentId: string;
  integrationIdentifier: string;
  platform: string;
  /** Novu API origin the bridge calls back for `platformApi`. */
  apiUrl: string;
  platformEvent: PlatformEventData;
}
