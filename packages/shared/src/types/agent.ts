/**
 * Controls whether an agent accepts inbound messages from senders that are not
 * yet linked to a Novu subscriber. Applies across all agent channels.
 *
 * - `restricted`: unknown/anonymous senders are rejected with a managed denial
 *   reply (any runtime) and no LLM dispatch fires. Self-hosted agent create
 *   defaults to restricted.
 * - `open`: on managed agents, unknown senders are auto-provisioned as
 *   lightweight subscribers (marked with agent-platform provenance) so the
 *   agent can reply; on custom-code / self-hosted agents, the turn is forwarded
 *   to the bridge with a null subscriber. Managed agent create defaults to open.
 *   Abuse mitigation is the customer's responsibility in this mode.
 * - `rule`: a known subscriber AND `accessRule` must evaluate truthy, for every
 *   message, edit, delete, click and reaction. Unknown senders, invalid rules and
 *   evaluation errors are refused.
 *
 * Always persisted on agents (create sets it; legacy rows were backfilled).
 */
export enum AgentSubscriberAccessEnum {
  OPEN = 'open',
  RESTRICTED = 'restricted',
  RULE = 'rule',
}

/** The chat platform an agent message arrives on. Access rules can match it as `channel.platform`. */
export enum AgentPlatformEnum {
  SLACK = 'slack',
  WHATSAPP = 'whatsapp',
  TEAMS = 'teams',
  EMAIL = 'email',
  TELEGRAM = 'telegram',
  SENDBLUE = 'sendblue',
  PHOTON_IMESSAGE = 'photon_imessage',
  WEB_CHAT = 'web_chat',
}

/** JSON Logic object evaluated over `subscriber.*`, `context.*` and `channel.platform`. */
export type AgentAccessRule = Record<string, unknown>;

/**
 * How the agent decides whether to reply in shared rooms (Slack/Teams threads).
 * DMs always reply without a mention regardless of this setting.
 *
 * - `mention_only`: shared rooms always require an explicit @mention.
 * - `auto_reply`: after the agent joins a nested Slack/Teams thread,
 *   unmentioned follow-ups in that thread are dispatched. Missing/legacy
 *   `behavior.replyPolicy` still means auto_reply so existing agents do not flip.
 * - `smart` (create default): `auto_reply` for as long as a single human is talking
 *   to the agent in the thread. Once a second person speaks, another agent is in
 *   the thread, or the incumbent @mentions another teammate, the agent posts a
 *   one-off notice and reverts to requiring an @mention there.
 */
export enum AgentReplyPolicyEnum {
  MENTION_ONLY = 'mention_only',
  AUTO_REPLY = 'auto_reply',
  SMART = 'smart',
}

/**
 * Provenance keys stamped on every auto-provisioned `Subscriber.data` blob.
 * Shared across the API resolver/adoption services, the sparse index in
 * `subscriber.schema.ts`, and the dashboard's "Auto-created" badge so they can
 * never drift. Flat scalar keys because `SubscriberCustomData` is a
 * `Record<string, scalar>`.
 */
export const AGENT_PROVISION_DATA_KEYS = {
  source: '__novu_source',
  platform: '__novu_platform',
  platformUserId: '__novu_platformUserId',
  agentIdentifier: '__novu_agentIdentifier',
  firstSeenAt: '__novu_firstSeenAt',
} as const;

/**
 * Sentinel value written to `Subscriber.data[AGENT_PROVISION_DATA_KEYS.source]`
 * for every subscriber auto-created from an inbound platform message. The
 * sparse index in `subscriber.schema.ts` keys off this marker — never mutate
 * without coordinating the index.
 */
export const AGENT_PLATFORM_PROVISION_SOURCE = 'agent-platform-provision' as const;

/**
 * Reserved `conversation.metadata` keys written by the framework auth gate when it
 * shows an unlinked author the sign-in CTA card, and read server-side to update
 * that card the moment the author links their account:
 * - `authCardMessageId`: platform message id of the posted CTA card (which message to edit).
 * - `authLinkedCard`: the fully-resolved "account linked" confirmation card to swap in.
 *
 * IMPORTANT: `@novu/framework` does not depend on `@novu/shared`, so it declares the
 * same literals in `packages/framework/src/resources/agent/auth-gate.ts`. These two
 * definitions MUST stay in sync.
 */
export const AGENT_AUTH_METADATA_KEYS = {
  authCardMessageId: '__novu:authCardMessageId',
  authLinkedCard: '__novu:authLinkedCard',
} as const;

/**
 * Reserved `conversation.metadata` keys for what decides whether the agent answers without an @mention.
 *
 * - `smartMentionRequired`: Smart reply-policy state that is not represented by participant count alone (a teammate
 *   @mention does not add a speaker until they reply).
 * - `threadSubscribed`: set by the agent's code, and wins over the reply policy. `true` (`ctx.subscribe()`) follows
 *   every message in the thread, `false` (`ctx.unsubscribe()`) requires an @mention. `@novu/framework` writes the
 *   same key.
 */
export const AGENT_REPLY_METADATA_KEYS = {
  threadSubscribed: '__novu:threadSubscribed',
  smartMentionRequired: '__novu:smartMentionRequired',
} as const;

export interface NovuEmailAttachment {
  filename: string;
  contentType: string;
  /** File size in bytes. */
  size?: number;
  /**
   * Base64-encoded file bytes. Present when the inbound mail server has the
   * file content available inline. Mutually exclusive with `url` — when both
   * are provided, `contentBase64` takes precedence during hydration.
   */
  contentBase64?: string;
  /**
   * Set to true when the attachment was over the per-attachment or aggregate
   * size cap and its bytes were not included in the payload.
   */
  truncated?: boolean;
  /** Presigned GET URL to download the attachment from S3. */
  url?: string;
}

export interface EmailWebhookDomainContext {
  id: string;
  name: string;
  data?: Record<string, string>;
}

export interface EmailWebhookRouteContext {
  address: string;
  data?: Record<string, string>;
}

export interface EmailWebhookPayload {
  messageId: string;
  inReplyTo?: string;
  references?: string;
  from: { address: string; name?: string };
  to: { address: string; name?: string }[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: NovuEmailAttachment[];
  date: string;
  headers?: Record<string, string>;
  domain?: EmailWebhookDomainContext;
  route?: EmailWebhookRouteContext;
  /** Decoded `Message._id` from a trailing `+nv{base36}` Reply-To token, when present. */
  originToken?: string;
  /**
   * Sender-authentication verdicts computed by the inbound-mail service
   * (`'pass'` / `'failed'`). Because the `From` header is trivially spoofable,
   * consumers that resolve a sender identity from it MUST treat the address as
   * untrusted unless both verdicts are `'pass'` and one of the domains below
   * is the address's domain. Optional for backward compatibility with payloads
   * produced before this field existed — a missing verdict must be treated as
   * unverified (fail closed).
   */
  dkim?: string;
  spf?: string;
  /**
   * The domains the verdicts vouch for: the d= domains whose DKIM signatures
   * verified, and the MAIL FROM domain SPF checked (null without one). Anyone
   * can pass both checks for a domain they own while writing someone else's
   * address in `From`, so a pass counts only when one of these is the `From`
   * domain (alignment, as in DMARC). Missing on payloads produced before them.
   */
  dkimDomains?: string[];
  spfDomain?: string | null;
}
