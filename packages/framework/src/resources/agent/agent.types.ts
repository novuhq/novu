import type { CardElement, ChatElement, Emoji } from 'chat';
import type { TriggerRecipientsPayload } from '../../shared';
import type { Awaitable } from '../../types/util.types';
import type { AgentError } from './agent.errors';
import type { PlatformEventHandler } from './platform-event.types';
import type { ToolApprovalRequestPayload } from './tool-approval/action-id';
export type { TriggerRecipientsPayload };

export enum AgentEventEnum {
  ON_MESSAGE = 'onMessage',
  ON_MESSAGE_UPDATED = 'onMessageUpdated',
  ON_MESSAGE_DELETED = 'onMessageDeleted',
  ON_ACTION = 'onAction',
  ON_RESOLVE = 'onResolve',
  ON_REACTION = 'onReaction',
  ON_ABORT = 'onAbort',
  ON_PLATFORM_EVENT = 'onPlatformEvent',
}

export type HumanInteractionKind = 'ask' | 'approve' | 'choose' | 'tell';

export type HumanOption = { id: string; label: string };
export type HumanOptionInput = string | HumanOption;

export type HumanCardPresentation = {
  title?: string;
  /**
   * Slack only. MCP catalog id (`stripe`, `github`), catalog display name,
   * or an `https://` URL (32×32). Ignored on Telegram, Teams, WhatsApp,
   * email, and web chat. Do not pass emoji names.
   */
  icon?: string;
  /** Secondary line under the title. Shown on every channel. */
  subtitle?: string;
  /** Optional details under the subtitle. Shown on every channel. */
  body?: string;
};

export type HumanApproveCard = HumanCardPresentation & {
  /** Approve button label. Defaults to `Approve`. */
  approveLabel?: string;
  /** Deny button label. Defaults to `Deny`. */
  denyLabel?: string;
  /**
   * Extra buttons after Approve / Deny (max 4). Do not invent
   * `trust-tool` / `trust-server` — Novu injects those on parked tool cards.
   */
  extraActions?: HumanOptionInput[];
};

export type HumanChooseCard = HumanCardPresentation & {
  /** Choose options (2–10). String label or `{ id, label }`. */
  options?: HumanOptionInput[];
};

/** Chrome descriptor returned by `askCard()` from `ctx.ask({ render })`. */
export type HumanAskChrome = HumanCardPresentation & { type: 'human-ask-card' };
/** Chrome descriptor returned by `approveCard()` from `ctx.approve({ render })`. */
export type HumanApproveChrome = HumanApproveCard & { type: 'human-approve-card' };
/** Chrome descriptor returned by `chooseCard()` from `ctx.choose({ render })`. */
export type HumanChooseChrome = HumanChooseCard & { type: 'human-choose-card' };
/** Chrome descriptor returned by `tellCard()` from `ctx.tell({ render })`. */
export type HumanTellChrome = HumanCardPresentation & { type: 'human-tell-card' };

export type HumanChrome = HumanAskChrome | HumanApproveChrome | HumanChooseChrome | HumanTellChrome;

type HumanThreadOptions = {
  /** Attribution label shown to the human (e.g. `"deploy-bot"`). */
  from?: string;
  /** Time until the request expires, in seconds (max 72h; default 24h). */
  ttlSeconds?: number;
  /**
   * Novu `subscriberId`(s) allowed to settle this request. First valid answer
   * wins. When omitted, the conversation's first subscriber participant is used.
   * The maximum number of subscribers is 50.
   */
  to?: string | string[];
};

export type HumanAskOptions = HumanThreadOptions & {
  card?: HumanCardPresentation;
};

/** `ctx.ask({ render })` — `card` is omitted; `render` builds the posted message. */
export type HumanAskRenderOptions = HumanThreadOptions & {
  render: HumanAskRenderFn;
};

export type HumanAskApproveOptions = HumanThreadOptions & {
  card?: HumanApproveCard;
};

/** `ctx.approve({ render })` — `card` is omitted; `render` builds the posted message. */
export type HumanAskApproveRenderOptions = HumanThreadOptions & {
  render: HumanApproveRenderFn;
};

export type HumanChooseOptions = HumanThreadOptions & {
  card?: HumanChooseCard;
};

/** `ctx.choose({ render })` — `card` is omitted; `render` builds the posted message. */
export type HumanChooseRenderOptions = HumanThreadOptions & {
  render: HumanChooseRenderFn;
};

export type HumanTellOptions = {
  /** Attribution label shown to the human (e.g. `"deploy-bot"`). */
  from?: string;
  /**
   * Novu `subscriberId`(s) this notice is addressed to. In-thread delivery
   * still posts one card on the current conversation.
   */
  to?: string | string[];
};

/** `ctx.tell({ render })` — `render` builds the posted message. */
export type HumanTellRenderOptions = HumanTellOptions & {
  render: HumanTellRenderFn;
};

/**
 * Outcome of a `ctx.ask` / `ctx.approve` / `ctx.choose` request, attached to
 * the later `onMessage` (ask) or `onAction` (approve / choose) turn.
 */
export type AgentHumanResponse = {
  /** Client-minted id returned by `ctx.ask` / `ctx.approve` / `ctx.choose`. */
  requestId: string;
  /** Public interaction identifier (`hi_...`). */
  interactionId: string;
  kind: HumanInteractionKind;
  /** Terminal status: `answered` | `approved` | `denied` | `expired` | `canceled` | `delivered`. */
  status: string;
  /** True when the TTL elapsed before a valid answer. Do not treat `text` / `optionId` as a verdict. */
  expired: boolean;
  /** Freeform reply text for `ask`. */
  text?: string;
  /** `approve`: `'approve'` | `'deny'`; `choose`: the picked option id. */
  optionId?: string;
  respondedBy?: string;
  /** Stable Novu subscriberId of whoever settled the interaction. */
  respondedBySubscriberId?: string;
};

// ---------------------------------------------------------------------------
// User-facing types (visible on ctx properties)
// ---------------------------------------------------------------------------

/** Identity of the user or bot that authored a message. */
export interface AgentMessageAuthor {
  userId: string;
  fullName: string;
  userName: string;
  isBot: boolean | 'unknown';
  /**
   * The author's email, when the platform provides it (Slack with the `users:read.email` scope,
   * Teams, email). Present even when the author is not linked to a subscriber.
   */
  email?: string;
  /**
   * `true` when the chat platform itself generated the message (e.g. Slackbot notices from
   * Slack's reserved `USLACK` user) rather than a person or bot. Absent means `false`.
   */
  isSystem?: boolean;
}

/** A file or media attachment included with a message. */
export interface AgentAttachment {
  type: string;
  url?: string;
  name?: string;
  mimeType?: string;
  size?: number;
}

export interface AgentReplyToContext {
  messageId: string;
}

/** An incoming message from the user in the current conversation. */
export interface AgentMessage {
  /** Plain-text content of the message. */
  text: string;
  /**
   * The message as GitHub-flavored Markdown, preserving platform formatting that `text` flattens:
   * bold, links, code, and structured content such as pasted Slack tables (rendered as GFM tables).
   * Absent when the message is plain prose (then `text` is complete); use `markdown ?? text`.
   */
  markdown?: string;
  /** Platform-native message ID (e.g. Slack `ts`, Teams `activityId`). */
  platformMessageId: string;
  author: AgentMessageAuthor;
  timestamp: string;
  attachments?: AgentAttachment[];
  /** Set when the user quote-replied to a prior message (WhatsApp, Telegram, Teams). */
  replyTo?: AgentReplyToContext;
  /**
   * Client-supplied per-message metadata (web chat only), e.g. what the user has open in the UI.
   * Sanitized to a flat map of string | number | boolean | null values; absent when empty.
   */
  metadata?: Record<string, unknown>;
}

/** Live state of the current conversation thread. */
export interface AgentConversation {
  /** Stable identifier for this conversation. */
  identifier: string;
  /** Lifecycle status (e.g. `'open'`, `'resolved'`). */
  status: string;
  /**
   * Human-readable title as the turn started. Novu starts it from the first message; change it with `ctx.setTitle()`.
   * Absent on Novu versions that do not send it.
   */
  title?: string;
  /**
   * Key/value store for this conversation.
   * Values are written via `ctx.metadata.set()` and readable on subsequent messages.
   */
  metadata: Record<string, unknown>;
  /** Number of messages exchanged so far; starts at 1 for the first message. */
  messageCount: number;
  createdAt: string;
  lastActivityAt: string;
}

/**
 * A single connect-time context value: either a bare string id, or a rich object with an `id`
 * and arbitrary `data`. Mirrors Novu's `ContextValue`.
 */
export type AgentContextValue = string | { id: string; data?: Record<string, unknown> };

/**
 * Connect-time context bound to the channel connection and resolved server-side for the current
 * turn.
 *
 * Populated by Novu from the context an integrator passes to the Connect button (e.g. the Slack
 * connect flow persists it on the `ChannelConnection`) or, on Web Chat, to `NovuProvider` with a
 * `contextHash`. It lets a single hosted agent serve many tenants: the agent reads its own
 * tenant/org out of the context to scope writes. Keys are integrator-defined context types (e.g.
 * `tenant`), mirroring Novu's `ContextPayload`.
 */
export type AgentContextPayload = Record<string, AgentContextValue>;

/** The Novu subscriber who initiated or is participating in the conversation. */
export interface AgentSubscriber {
  /** Stable Novu subscriber ID. */
  subscriberId: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  avatar?: string;
  locale?: string;
  /** Arbitrary custom data attached to the subscriber in Novu. */
  data?: Record<string, unknown>;
}

/** Workflow-origin notification for this turn. */
export interface AgentNotification<TPayload extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  /** User-facing workflow slug — same string as `ctx.trigger(workflowId)`. */
  workflowId: string;
  messageId: string;
  platformMessageId: string;
  sentAt: string;
  body: string;
  payload: TPayload;
}

/**
 * Tool-call details on a tool-related history entry. Which fields are set depends on the
 * entry's `type` (`tool_approval_request`, `tool_approval_decision`, or `tool_result`).
 */
export interface AgentToolData {
  /** Id of the tool call. */
  toolCallId?: string;
  /** Name of the tool. */
  toolName?: string;
  /** Id linking an approval request to its decision. */
  approvalId?: string;
  /** Arguments the tool was called with. */
  input?: Record<string, unknown>;
  /** Whether the tool call was approved or denied. */
  approved?: boolean;
  /** What the tool returned (or the `execution-denied` marker for a denied call). */
  output?: unknown;
}

/**
 * A single entry in the conversation history.
 * `ctx.history` is an ordered array of these entries — map them to your LLM's
 * message format before making a model call.
 */
export interface AgentHistoryEntry {
  /** Message role: `'user'`, `'assistant'`, or `'system'`. */
  role: string;
  /**
   * The kind of entry: `'message'`, `'edit'`, `'signal'`, a tool-lifecycle event
   * (`'tool_approval_request'`, `'tool_approval_decision'`, `'tool_result'`), or `'run_finish'` for a turn the user
   * stopped (`richContent.lifecycle.outcome === 'aborted'`).
   */
  type: string;
  /** Plain-text representation of the message content. */
  content: string;
  richContent?: Record<string, unknown>;
  senderName?: string;
  /** Structured data for `signal` entries (e.g. metadata updates). */
  signalData?: { type: string; payload?: Record<string, unknown> };
  /** Tool-call details — set on tool-lifecycle entries (`tool_*`). */
  toolData?: AgentToolData;
  createdAt: string;
}

/** Resolved inbound email domain metadata (present when `platform === 'email'`). */
export interface AgentEmailDomainContext {
  id: string;
  name: string;
  data?: Record<string, string>;
}

/** Resolved inbound email route metadata (present when `platform === 'email'`). */
export interface AgentEmailRouteContext {
  address: string;
  data?: Record<string, string>;
}

/** Resolved inbound email envelope (present when `platform === 'email'`). */
export interface AgentEmailContext {
  domain?: AgentEmailDomainContext;
  route?: AgentEmailRouteContext;
  /**
   * Platform-native Message-ID of the message that started this email thread.
   * Equals the current message ID on the first message of a thread.
   */
  rootMessageId?: string;
}

/** Platform-specific identifiers for the thread and channel. */
export interface AgentPlatformContext {
  /** Platform-native thread ID (e.g. Slack thread `ts`, Teams conversation ID). */
  threadId: string;
  /** Platform-native channel or chat ID. */
  channelId: string;
  /** Whether the message arrived in a direct message rather than a shared channel. */
  isDM: boolean;
  /** Platform-native raw message payload from the chat SDK adapter (e.g. email `NovuEmailRawMessage`). */
  message?: unknown;
  /** Resolved inbound email routing metadata extracted from the raw payload. */
  email?: AgentEmailContext;
}

// ---------------------------------------------------------------------------
// Rich content types
// ---------------------------------------------------------------------------

export interface FileRef {
  filename: string;
  mimeType?: string;
  /**
   * Inline file data. Binary values are encoded to base64 before being sent to Novu.
   * Node Buffers are supported because Buffer extends Uint8Array.
   *
   * Limit: <= 5 MB decoded. Use `url` for larger files.
   */
  data?: string | Uint8Array | ArrayBuffer | Blob;
  /**
   * Publicly-accessible HTTP(S) URL. Recommended for larger files.
   *
   * Server-side limits: 25 MB per file, 15 files per message, 50 MB aggregate.
   */
  url?: string;
}

/**
 * Content accepted by ctx.reply() and handle.edit().
 *
 * - `string` — plain text or markdown; converted to platform format by the chat SDK
 * - `ChatElement` — interactive card built with Card(), Button(), etc.
 *
 * For file attachments, pass a `files` array as the second argument to reply()/edit().
 * Cards and files can be combined on platforms that support it (e.g. WhatsApp sends media then the card).
 */
export type MessageContent = string | ChatElement;

/**
 * Reply text as it is generated, e.g. an AI SDK `textStream`. Accepted by ctx.reply() and as an
 * `onMessage` return value: channels that support it show the reply growing, others get it whole.
 */
export type ReplyStream = AsyncIterable<string>;

export function isReplyStream(value: unknown): value is ReplyStream {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

/** Platform message id or an inbound message to quote in the outbound reply. */
export type QuoteReplyTarget = { messageId: string } | Pick<AgentMessage, 'platformMessageId'>;

export interface AgentReplyOptions {
  files?: FileRef[];
  quoteReply?: QuoteReplyTarget;
}

/**
 * Wrapper for handler return values that need delivery options beyond bare content.
 *
 * @example
 *   return { content: 'Done', quoteReply: message };
 */
export interface AgentHandlerReply {
  content: MessageContent;
  files?: FileRef[];
  quoteReply?: QuoteReplyTarget;
}

export function isAgentHandlerReply(value: unknown): value is AgentHandlerReply {
  return typeof value === 'object' && value !== null && 'content' in value && !('type' in value);
}

/** Normalized content shape sent over HTTP to the reply endpoint. */
export interface ReplyContent {
  markdown?: string;
  card?: CardElement;
  toolApprovalCard?: ToolApprovalCard;
  files?: FileRef[];
}

/**
 * Data carried by a button click or other interactive action.
 *
 * Used both on the bridge wire (`AgentBridgeRequest.action`) and as the
 * handler-facing argument passed to `onAction(action, ctx)`.
 */
export interface AgentAction {
  /** The `id` prop of the clicked `<Button>` or action element. */
  id: string;
  /** The `value` prop of the clicked element, if set. */
  value?: string;
  /** Platform-native message ID of the message containing the clicked button/action. */
  sourceMessageId?: string;
}

/**
 * A tool call that requires user approval before it runs.
 * Pass this to `ctx.toolApproval.request()` when your agent wants to gate a tool.
 */
export interface AgentToolCall {
  id: string;
  name: string;
  input?: Record<string, unknown>;
}

/**
 * Presentation descriptor for Novu's built-in tool-approval card. Returned by the
 * injected `approvalCard()` helper. Novu renders it natively on Slack and as a
 * portable fallback elsewhere; Approve/Deny action ids are always supplied by Novu.
 *
 * Channel mapping (self-hosted):
 * - **Slack (native card):** `icon`, `title`, `subtitle`, `body`, `approveLabel`, `denyLabel`
 * - **Other channels (portable card):** `title`, `subtitle`, `approveLabel`, `denyLabel`
 *
 * `icon` and `body` are ignored on non-Slack channels — the portable fallback has no
 * card image or body block. Catalog icons are 32×32; custom `https://` URLs should match.
 */
export interface ToolApprovalCard {
  type: 'tool-approval-card';
  /** Slack only. Catalog id (`'stripe'`), `https://` URL, or omit to auto-match the tool name. Use 32×32 px for custom URLs. */
  icon?: string;
  /** All channels. Card title. Defaults to `Tool approval required`. */
  title?: string;
  /** All channels. Card subtitle; auto-generated from the tool name/input when omitted. */
  subtitle?: string;
  /** Slack only. Optional markdown body (e.g. argument preview). Not shown on portable fallback. */
  body?: string;
  /** All channels. Approve button label. Defaults to `Approve`. */
  approveLabel?: string;
  /** All channels. Deny button label. Defaults to `Deny`. */
  denyLabel?: string;
}

/**
 * Returned by `ctx.toolApproval.request()`. Return it from `onMessage` to post
 * an approval card and end the turn until the user approves or denies.
 */
export class PendingApproval {
  readonly __novuPendingApproval = true as const;
}

/** Arguments passed to `ctx.ask({ render })`. */
export interface HumanAskRenderArgs {
  requestId: string;
  askCard: (overrides?: Omit<HumanAskChrome, 'type'>) => HumanAskChrome;
}

/** Arguments passed to `ctx.approve({ render })`. */
export interface HumanApproveRenderArgs {
  requestId: string;
  actionIds: { approve: string; deny: string };
  approveCard: (overrides?: Omit<HumanApproveChrome, 'type'>) => HumanApproveChrome;
}

/** Arguments passed to `ctx.choose({ render })`. */
export interface HumanChooseRenderArgs {
  requestId: string;
  actionIds: { option: (optionId: string) => string };
  chooseCard: (overrides?: Omit<HumanChooseChrome, 'type'>) => HumanChooseChrome;
}

/** Arguments passed to `ctx.tell({ render })`. */
export interface HumanTellRenderArgs {
  requestId: string;
  tellCard: (overrides?: Omit<HumanTellChrome, 'type'>) => HumanTellChrome;
}

export type HumanAskRenderFn = (args: HumanAskRenderArgs) => Awaitable<ChatElement | HumanAskChrome>;
export type HumanApproveRenderFn = (args: HumanApproveRenderArgs) => Awaitable<ChatElement | HumanApproveChrome>;
export type HumanChooseRenderFn = (args: HumanChooseRenderArgs) => Awaitable<ChatElement | HumanChooseChrome>;
export type HumanTellRenderFn = (args: HumanTellRenderArgs) => Awaitable<ChatElement | HumanTellChrome>;

/** Optional customization for tool approval messages. */
export interface ToolApprovalConfig {
  /**
   * Build the approval message shown while waiting for a decision.
   *
   * Return `approvalCard(...)` for Novu's channel-adaptive card (native on Slack,
   * fallback elsewhere), or return a string/`Card` to take full control (portable
   * on every channel). Use the provided `actionIds` on your own buttons.
   */
  renderApproval?: (args: {
    toolCall: AgentToolCall;
    actionIds: { approve: string; deny: string };
    approvalCard: (overrides?: Omit<ToolApprovalCard, 'type'>) => ToolApprovalCard;
  }) => MessageContent | ToolApprovalCard;
}

/**
 * How Novu treats unknown/unlinked senders of a distributed agent, mirrored onto
 * the bridge wire so the framework can gate before running a handler:
 * - `open`: anyone may talk to the agent (unknown senders are auto-provisioned).
 * - `restricted`: only authenticated, linked subscribers proceed; unlinked authors
 *   are shown an auth CTA and short-circuited.
 * - `rule`: only a known subscriber who matches the agent's access rule may send
 *   messages, edits, deletes, clicks or reactions. Enforced server-side.
 */
export type AgentSubscriberAccess = 'open' | 'restricted' | 'rule';

/** Passed to `onToolApproval` when the user clicks Approve or Deny. */
export interface ToolApprovalDecision {
  /** The tool that was awaiting approval. */
  toolCall: AgentToolCall;
  /** `true` if the user approved, `false` if they denied. */
  approved: boolean;
  /**
   * Handle to the approval message. When you register `onToolApproval`, you own
   * card cleanup — call `edit()` or `delete()` as needed. When the framework
   * handles the approval click, the card is deleted for you.
   */
  approvalMessage: ReplyHandle;
}

/** Controls on `ctx.toolApproval` for gating tool calls. */
export type ToolApprovalRequestOptions = {
  from?: string;
  ttlSeconds?: number;
  to?: string | string[];
};

export interface ToolApprovalControl {
  /**
   * Post an approval message and pause the turn.
   * Return the result (`return ctx.toolApproval.request(...)`) from `onMessage`
   * to end the turn until the user decides.
   */
  request(toolCall: AgentToolCall, opts?: ToolApprovalRequestOptions): Promise<PendingApproval>;
}

// ---------------------------------------------------------------------------
// Context + handlers
// ---------------------------------------------------------------------------

/** An emoji reaction added to or removed from a message. */
export interface AgentReaction {
  /** Platform-native ID of the message that was reacted to. */
  messageId: string;
  emoji: { name: string };
  /** `true` when the reaction was added, `false` when it was removed. */
  added: boolean;
  /** The message that was reacted to, if available. */
  message: AgentMessage | null;
}

/**
 * Handle to a message posted via ctx.reply(). Mirrors the chat SDK's `SentMessage`
 * primitive: edits apply in-place on the platform (same platform message, content changes)
 * and never post a new message.
 */
export interface ReplyHandle {
  /** Platform-native message id (e.g. Slack ts, Teams activityId). */
  readonly messageId: string;
  /** Platform-native thread id this message lives in. */
  readonly platformThreadId: string;
  /** Edit this message in place with new content. Returns the same handle for chaining. */
  edit(content: MessageContent, options?: { files?: FileRef[] }): Promise<ReplyHandle>;
  /** Delete this message from the platform. Removes the rendered message only — history is preserved. */
  delete(): Promise<void>;
}

export interface AgentHandlerContext {
  /** Live state of the current conversation, including persisted metadata. */
  readonly conversation: AgentConversation;
  /**
   * The Novu subscriber who sent the message, or `null` if Novu could not
   * resolve a subscriber for this conversation.
   */
  readonly subscriber: AgentSubscriber | null;
  /**
   * Context resolved server-side for this turn, or `null` when none was bound: from the channel
   * connection or endpoint (Slack, Teams, Telegram), or from the subscriber session on Web Chat,
   * where it is only forwarded when every active Novu In-App integration of the environment
   * enforces HMAC (session start then requires a matching `contextHash`).
   *
   * Before using it to authorize or scope writes (e.g. by the customer's tenant), check that
   * `subscriber` belongs to that tenant, since a `contextHash` is not tied to a subscriber, and trust
   * the context `id` rather than its stored `data`.
   */
  readonly context: AgentContextPayload | null;
  /**
   * The Novu notification this turn is replying to (workflow origin), or `null` when the
   * conversation was not opened from a workflow send.
   */
  readonly notification: AgentNotification | null;
  /**
   * Settled `ctx.ask` / `ctx.approve` / `ctx.choose` payload when this
   * `onMessage` or `onAction` turn answered (or expired) a human interaction.
   * `null` on ordinary chat and button clicks.
   */
  readonly humanResponse: AgentHumanResponse | null;
  /**
   * Full conversation history as an ordered array of entries.
   * Map to your LLM's message format before making a model call:
   * `ctx.history.map(h => ({ role: h.role, content: h.content }))`
   */
  readonly history: AgentHistoryEntry[];
  /** Platform identifier (e.g. `'slack'`, `'msteams'`, `'in-app'`). */
  readonly platform: string;
  /** Platform-specific thread and channel identifiers. */
  readonly platformContext: AgentPlatformContext;
  /**
   * Aborts when the user stops this turn. Novu reports the stop on the turn's next event delivery
   * (a reply, typing status or custom event; a streamed reply only once it ends), so long work between
   * deliveries runs on until then.
   * Pass it to your model calls (e.g. AI SDK `abortSignal`); `@novu/framework/langchain` wires it in for you.
   * The turn then ends as `aborted` and `onError` is not called.
   */
  readonly signal: AbortSignal;

  /**
   * Post a message to the conversation and return a handle to it.
   * Use the handle to edit the message in place later — no second post.
   *
   * @example
   *   const msg = await ctx.reply('Thinking…');
   *   await msg.edit('Here is the answer');
   *
   * @example with file attachment
   *   await ctx.reply('Here is your report', {
   *     files: [{ filename: 'report.pdf', url: 'https://...' }],
   *   });
   *
   * @example quote-reply to the triggering inbound message
   *   await ctx.reply('answer', { quoteReply: message });
   *
   * @example stream the reply as the model writes it (resolves once the stream ends)
   *   await ctx.reply(result.textStream);
   */
  reply(content: MessageContent | ReplyStream, options?: AgentReplyOptions): Promise<ReplyHandle>;
  /**
   * Gate tool calls that need user approval before they run.
   *
   * @example
   *   if (needsApproval(toolCall)) {
   *     return ctx.toolApproval.request(toolCall);
   *   }
   */
  readonly toolApproval: ToolApprovalControl;
  /**
   * Mark the conversation as resolved. Optionally provide a summary for the resolution record.
   * Triggers the `onResolve` handler if one is registered.
   */
  resolve(summary?: string): void;
  /**
   * Stop following this thread: from the next message on, the agent answers here only when it is @mentioned, whatever
   * the reply policy. It undoes `ctx.subscribe()` from `onPlatformEvent`. Direct messages are not affected.
   * Flushed with the next reply or on handler completion.
   */
  unsubscribe(): void;
  /**
   * Persistent key/value store for this conversation.
   *
   * - `get(key)` — read a value from the current metadata state
   * - `set(key, value)` — write a value (flushed with the next reply or on handler completion)
   * - `delete(key)` — remove a key
   * - `clear()` — reset metadata to `{}`
   * - `current` — readonly snapshot of the current state
   */
  metadata: {
    get(key: string): unknown;
    set(key: string, value: unknown): void;
    delete(key: string): void;
    clear(): void;
    readonly current: Readonly<Record<string, unknown>>;
  };
  /**
   * Trigger a Novu workflow from within this agent handler.
   *
   * Signals are batched and flushed with the next `ctx.reply()`, or automatically when the
   * handler completes. The workflow executes asynchronously — the agent reply is not blocked.
   *
   * @param workflowId - Workflow identifier (e.g. `'escalation-email'`).
   * @param opts.to - Recipient(s). Omit to target the conversation's resolved subscriber.
   * @param opts.payload - Data forwarded to the workflow payload schema.
   *
   * @example
   *   // Target the conversation subscriber automatically
   *   ctx.trigger('follow-up-email', { payload: { reason: 'unresolved' } });
   *
   *   // Explicit recipient
   *   ctx.trigger('escalation-email', { to: 'agent-inbox', payload: { priority: 'high' } });
   *
   *   // Topic broadcast
   *   ctx.trigger('team-alert', { to: { type: 'Topic', topicKey: 'support-team' } });
   */
  trigger(workflowId: string, opts?: { to?: TriggerRecipientsPayload; payload?: Record<string, unknown> }): void;
  /**
   * Ask the conversation subscriber a freeform question. Queued and flushed
   * with the next `ctx.reply()`, or automatically when the handler completes.
   * The answer arrives later on `onMessage` with `ctx.humanResponse` set.
   * Pass `to` to let any listed subscriber settle (first valid answer wins).
   *
   * @returns A `requestId` you can match against `ctx.humanResponse.requestId`.
   *
   * @example
   *   ctx.ask('What environment should we deploy to?');
   *   ctx.ask('Which environment?', { to: 'alice' });
   *   ctx.ask({ render: ({ askCard }) => askCard({ title: 'What environment?' }) });
   *   // `card` cannot be passed alongside `render` — return askCard(...) or a Card.
   */
  ask(question: string, opts?: HumanAskOptions | HumanAskRenderOptions): string;
  ask(opts: HumanAskOptions & { card: HumanCardPresentation & { title: string } }): string;
  ask(opts: HumanAskRenderOptions): string;
  /**
   * Ask the conversation subscriber to approve or deny an action.
   * The verdict arrives later on `onAction` with `ctx.humanResponse` set.
   * Pass `to` to let any listed subscriber settle (first valid answer wins).
   *
   * @returns A `requestId` you can match against `ctx.humanResponse.requestId`.
   *
   * @example
   *   ctx.approve('Deploy v2.4.1 to production?');
   *   ctx.approve('Deploy v2.4.1?', { to: ['alice', 'bob'] });
   *   ctx.approve({
   *     render: ({ actionIds, approveCard }) =>
   *       approveCard({ title: 'Refund $25?', extraActions: ['Escalate'] }),
   *   });
   *   // `card` cannot be passed alongside `render` — return approveCard(...) or a Card.
   */
  approve(action: string, opts?: HumanAskApproveOptions | HumanAskApproveRenderOptions): string;
  approve(opts: HumanAskApproveOptions & { card: HumanApproveCard & { title: string } }): string;
  approve(opts: HumanAskApproveRenderOptions): string;
  /**
   * Ask the conversation subscriber to pick one of several options (2–10).
   * The pick arrives later on `onAction` with `ctx.humanResponse` set.
   * Pass `to` to let any listed subscriber settle (first valid answer wins).
   *
   * @returns A `requestId` you can match against `ctx.humanResponse.requestId`.
   *
   * @example
   *   ctx.choose('Which region?', ['us-east', 'eu-west', 'ap-south']);
   *   ctx.choose({
   *     render: ({ chooseCard }) =>
   *       chooseCard({ title: 'Which region?', options: ['us-east', 'eu-west'] }),
   *   });
   *   // `card` cannot be passed alongside `render` — return chooseCard(...) or a Card.
   */
  choose(question: string, options: HumanOptionInput[], opts?: HumanChooseOptions | HumanChooseRenderOptions): string;
  choose(opts: HumanChooseOptions & { card: HumanChooseCard & { title: string } }): string;
  choose(opts: HumanChooseRenderOptions): string;
  /**
   * Send a one-way notification to the conversation subscriber. Nothing to wait
   * on — `tell` never sets `ctx.humanResponse`.
   *
   * @example
   *   ctx.tell('Deploy finished. v2.4.1 is live.');
   *   ctx.tell({ render: ({ tellCard }) => tellCard({ title: 'Deploy finished.' }) });
   *   // `card` cannot be passed alongside `render` — return tellCard(...) or a Card.
   */
  tell(message: string, opts?: HumanTellOptions | HumanTellRenderOptions): string;
  tell(opts: HumanTellRenderOptions): string;
  /**
   * Add an emoji reaction to any platform message.
   * Reactions are queued and sent with the next `ctx.reply()`, or flushed automatically
   * when the handler completes (same batching contract as `ctx.trigger()`).
   *
   * @param messageId - Platform-native message ID to react to (e.g. Slack `ts`).
   * @param emojiName - Emoji short-name (e.g. `'thumbs_up'`, `'check_mark'`).
   *
   * @example
   *   ctx.addReaction(ctx.reaction!.messageId, 'check_mark');
   *   await ctx.reply('Done!');
   */
  addReaction(messageId: string, emojiName: Emoji): void;
  /**
   * Delete a platform message by id. Queued and flushed with the next `ctx.reply()`,
   * or automatically when the handler completes (same batching as `ctx.addReaction()`).
   * Deletes the rendered message only — conversation history is preserved.
   *
   * @example
   *   ctx.deleteMessage(ctx.action!.sourceMessageId!);
   *   await ctx.reply('Processing…');
   */
  deleteMessage(messageId: string): void;
  /**
   * Emit a custom AgentEvent (event mode only — no-op when the bridge omits `eventsUrl`).
   */
  emit(event: { name: string; data: unknown }): Promise<void>;
  /**
   * Rename the conversation, e.g. with a few words on what it is about. Posts immediately (like `emit()`).
   * Novu saves the title, cut to 200 characters, and Web Chat clients show the new one.
   * `ctx.conversation.title` keeps the title the turn started with.
   *
   * @example
   *   await ctx.setTitle('Refund for order #123');
   */
  setTitle(title: string): Promise<void>;
  /**
   * Control the typing / "Thinking…" status for the current turn.
   * Posts immediately (like `reply()`), updating the indicator Novu already shows on inbound.
   *
   * @example
   *   await ctx.typing('Searching the docs…'); // set / replace the status text
   *   await ctx.typing();                       // reset to the default "Thinking…"
   *   await ctx.typing.stop();                  // clear it for this turn
   *
   * Behaviour is best-effort per platform: custom text shows on Slack-like platforms,
   * a generic typing bubble on others, and is a no-op where there is no typing channel
   * (e.g. email). A normal turn that ends with `ctx.reply()` clears the status automatically.
   */
  typing: TypingControl;
}

/** Context passed to the `onMessage` handler. */
export interface AgentMessageContext extends AgentHandlerContext {
  readonly event: 'onMessage';
}

/** Context passed to the `onMessageUpdated` handler. */
export interface AgentMessageUpdatedContext extends AgentHandlerContext {
  readonly event: 'onMessageUpdated';
  /** The message as it read before this edit. `null` when the channel does not send the old body. */
  readonly previousMessage: AgentMessage | null;
}

/** Context passed to the `onMessageDeleted` handler. */
export interface AgentMessageDeletedContext extends AgentHandlerContext {
  readonly event: 'onMessageDeleted';
}

/** Context passed to the `onAction` handler. */
export interface AgentActionContext extends AgentHandlerContext {
  readonly event: 'onAction';
  /** The button click or interactive action that triggered this handler. */
  readonly action: AgentAction;
}

/** Context passed to the `onReaction` handler. */
export interface AgentReactionContext extends AgentHandlerContext {
  readonly event: 'onReaction';
  /** The emoji reaction that triggered this handler. */
  readonly reaction: AgentReaction;
}

/** Context passed to the `onResolve` handler. */
export interface AgentResolveContext extends AgentHandlerContext {
  readonly event: 'onResolve';
}

/** The turn the user stopped, as passed to `onAbort`. */
export interface AgentAbortedTurn {
  /** The stopped turn's delivery id. */
  turnId: string;
  /** The inbound message that started the stopped turn (its `message.platformMessageId`), when it had one. */
  platformMessageId?: string;
}

/** Context passed to the `onAbort` handler. */
export interface AgentAbortContext extends AgentHandlerContext {
  readonly event: 'onAbort';
  /** The turn the user stopped. */
  readonly abortedTurn: AgentAbortedTurn;
}

export type AgentContext =
  | AgentMessageContext
  | AgentMessageUpdatedContext
  | AgentMessageDeletedContext
  | AgentActionContext
  | AgentReactionContext
  | AgentResolveContext
  | AgentAbortContext;

/** Event handlers for a conversational agent. */
export interface AgentHandlers {
  /**
   * Fires on every text message the user sends.
   *
   * @param message - The incoming message that triggered this handler.
   * @param ctx - Conversation history, subscriber, metadata, and reply/trigger methods.
   *
   * Return a string, JSX card or {@link ReplyStream} to reply, or call `ctx.reply()` directly
   * for more control (e.g. editing a message in place).
   */
  onMessage: (
    message: AgentMessage,
    ctx: AgentMessageContext
  ) => Awaitable<MessageContent | ReplyStream | AgentHandlerReply | PendingApproval | void>;
  /**
   * Fires when the user edits a previously sent message. Does not re-run `onMessage`.
   *
   * @param message - The message after the edit (same `platformMessageId`).
   * @param ctx - `ctx.previousMessage` is the body before this edit, when the channel sent it.
   */
  onMessageUpdated?: (
    message: AgentMessage,
    ctx: AgentMessageUpdatedContext
  ) => Awaitable<MessageContent | AgentHandlerReply | void>;
  /**
   * Fires when the user deletes a message. Does not re-run `onMessage`.
   *
   * @param message - The removed message. `text` is the last known body and may be empty
   *   when the channel did not send a snapshot.
   */
  onMessageDeleted?: (
    message: AgentMessage,
    ctx: AgentMessageDeletedContext
  ) => Awaitable<MessageContent | AgentHandlerReply | void>;
  /**
   * Fires when the user adds or removes an emoji reaction to a message.
   *
   * @param reaction - The emoji reaction (carries the emoji and whether it was added or removed).
   * @param ctx - Conversation context (history, subscriber, metadata, reply/trigger methods).
   *
   * Return a string or card to post a reply, or return nothing to silently acknowledge.
   */
  onReaction?: (
    reaction: AgentReaction,
    ctx: AgentReactionContext
  ) => Awaitable<MessageContent | AgentHandlerReply | void>;
  /**
   * Fires when the user clicks a `<Button>` or other interactive element.
   *
   * @param action - The interactive action that triggered this handler.
   *   `action.id` is the `id` prop of the clicked element; `action.value` is its `value` prop.
   * @param ctx - Conversation context (history, subscriber, metadata, reply/trigger methods).
   *
   * Return a string or card to reply, or return nothing to silently acknowledge the click.
   */
  onAction?: (action: AgentAction, ctx: AgentActionContext) => Awaitable<MessageContent | AgentHandlerReply | void>;
  /**
   * Fires after `ctx.resolve()` is called and the conversation is marked resolved.
   * Use for post-resolution side-effects (e.g. triggering a follow-up workflow).
   *
   * @param ctx - Conversation context. Access subscriber and conversation via
   *   `ctx.subscriber` and `ctx.conversation`.
   */
  onResolve?: (ctx: AgentResolveContext) => Awaitable<MessageContent | AgentHandlerReply | void>;
  /**
   * Fires in a new turn after the user stopped a running one. The stopped turn already ended as
   * `aborted`; use this to follow up on what it left behind (e.g. offer to undo its changes).
   *
   * @param ctx - Conversation context, plus `ctx.abortedTurn` naming the stopped turn.
   *
   * Return a string or card to reply, or return nothing to post nothing.
   */
  onAbort?: (ctx: AgentAbortContext) => Awaitable<MessageContent | AgentHandlerReply | void>;
  /**
   * Fires when the user approves or denies a tool call you previously gated with
   * `ctx.toolApproval.request()`.
   *
   * @param decision - The tool, the user's verdict, and a handle to the approval message.
   * @param ctx - Conversation context (history, subscriber, metadata, reply/trigger methods).
   *
   * Run the tool (or skip it), then return a reply or call `ctx.reply()` directly.
   * Register this handler whenever you call `ctx.toolApproval.request()` in `onMessage`.
   */
  onToolApproval?: (
    decision: ToolApprovalDecision,
    ctx: AgentActionContext
  ) => Awaitable<MessageContent | AgentHandlerReply | void>;
  /**
   * Optional turn failure handler. Return `{ suppress: true }` to skip user notification,
   * return message content for a custom user reply, or return nothing to auto-report
   * `{ error: true }` to Novu (generic end-user copy delivered by the API).
   */
  onError?: (
    error: AgentError,
    ctx:
      | AgentMessageContext
      | AgentMessageUpdatedContext
      | AgentMessageDeletedContext
      | AgentActionContext
      | AgentReactionContext
      | AgentResolveContext
      | AgentAbortContext
  ) => Awaitable<AgentErrorResult>;
  /**
   * Fires for platform events Novu does not handle itself (e.g. Slack `link_shared` for link unfurling), when the
   * integration lists the event type under its forwarded platform events.
   *
   * @param platform - Which platform sent the event. Checking it narrows `event`.
   * @param event - The event: `type`, `payload`, `workspaceId`, and `subscriberId` (the subscriber linked to the user
   *   who caused it, or `null`). `event.is('link_shared')` narrows `payload`.
   * @param ctx - `ctx.platformApi` calls the platform's API with the integration's credentials. Platform events are not
   *   part of a conversation, so there is no `reply`.
   */
  onPlatformEvent?: PlatformEventHandler;
  /**
   * Customize how approval messages look. Omit to use the built-in Approve/Deny card.
   */
  toolApproval?: ToolApprovalConfig;
}

export type AgentErrorSuppress = { suppress: true };
export type AgentErrorResult = MessageContent | AgentHandlerReply | void | AgentErrorSuppress;

export function isAgentErrorSuppress(result: AgentErrorResult | undefined): result is AgentErrorSuppress {
  return typeof result === 'object' && result !== null && 'suppress' in result && result.suppress === true;
}

export interface Agent {
  id: string;
  handlers: AgentHandlers;
  /**
   * @internal Set by `agent()` / ai-sdk registration. True when the application
   * author registered `onToolApproval` (full manual card cleanup). False when
   * only a framework wrapper handles approval clicks (auto-delete after handler).
   */
  userOnToolApproval?: boolean;
}

// ---------------------------------------------------------------------------
// Internal types (bridge protocol — not exposed to SDK consumers)
// ---------------------------------------------------------------------------

export interface AgentBridgeRequest {
  version: number;
  timestamp: string;
  deliveryId: string;
  event: string;
  agentId: string;
  replyUrl: string;
  /** When present, the SDK emits AgentEvents to this URL instead of using replyUrl. */
  eventsUrl?: string;
  conversationId: string;
  integrationIdentifier: string;
  action: AgentAction | null;
  message: AgentMessage | null;
  /**
   * The message as it read before an `onMessageUpdated` edit. Optional on the wire
   * for backward compatibility; absent → `ctx.previousMessage` is `null`.
   */
  previousMessage?: AgentMessage | null;
  reaction: AgentReaction | null;
  conversation: AgentConversation;
  subscriber: AgentSubscriber | null;
  /**
   * Effective subscriber-access policy for this agent (`open` | `restricted` | `rule`),
   * resolved server-side. Drives the framework's built-in auth gate: on a
   * `restricted` agent an unlinked author is short-circuited with an auth CTA
   * before any handler runs. Optional on the wire for backward compatibility;
   * absent is treated as `open` (no gating).
   */
  subscriberAccess?: AgentSubscriberAccess;
  /**
   * Connect-time context resolved server-side for this turn (trusted). Optional on the wire so
   * older API versions that don't send it remain compatible; absent → `ctx.context` is `null`.
   */
  context?: AgentContextPayload | null;
  /**
   * The Novu notification this turn is replying to, when the conversation was opened (or
   * re-attached) from a workflow send. Optional on the wire for backward compatibility;
   * absent → `ctx.notification` is `null`.
   */
  notification?: AgentNotification | null;
  /**
   * Settled human-interaction payload when this `onMessage` / `onAction` turn
   * answered or expired a `ctx.ask` / `ctx.approve` / `ctx.choose`. Optional on
   * the wire for backward compatibility; absent → `ctx.humanResponse` is `null`.
   */
  humanResponse?: AgentHumanResponse | null;
  /**
   * The turn the user stopped, on an `onAbort` delivery. Optional on the wire for backward
   * compatibility; absent on every other event.
   */
  abortedTurn?: AgentAbortedTurn | null;
  history: AgentHistoryEntry[];
  platform: string;
  platformContext: AgentPlatformContext;
}

export type MetadataSignal =
  | { type: 'metadata'; action: 'set'; key: string; value: unknown }
  | { type: 'metadata'; action: 'delete'; key: string }
  | { type: 'metadata'; action: 'clear' };

/**
 * Queued by `ctx.trigger()` — instructs Novu to fire a workflow from inside an agent handler.
 *
 * - `workflowId` — the workflow identifier (same string used in `novu.events.trigger()`).
 * - `to` — recipient(s) for the workflow. Accepts a subscriberId string, a subscriber object,
 *   a topic, or arrays thereof. When omitted, Novu falls back to the conversation's resolved
 *   subscriber. If no subscriber can be resolved, the trigger is skipped and a warning is logged.
 * - `payload` — arbitrary data forwarded to the workflow's payload schema.
 */
export type TriggerSignal = {
  type: 'trigger';
  workflowId: string;
  to?: TriggerRecipientsPayload;
  payload?: Record<string, unknown>;
};

/**
 * Queued by `ctx.ask` / `ctx.approve` / `ctx.choose` / `ctx.tell` — instructs
 * Novu to create a human interaction in the current conversation thread.
 */
export type HumanSignalCard = {
  title?: string;
  icon?: string;
  subtitle?: string;
  body?: string;
  approveLabel?: string;
  denyLabel?: string;
  extraActions?: HumanOptionInput[];
  options?: HumanOptionInput[];
};

export type HumanSignal = {
  type: 'human';
  kind: HumanInteractionKind;
  requestId: string;
  /**
   * When set, Novu mints `human:{actionIdentifier}:…` button ids (the
   * `requestId` when a HITL `render*` helper is used). Omitted = public `hi_…`.
   */
  actionIdentifier?: string;
  /**
   * The only content carrier: chrome presentation (built from the simple args or
   * the `card` arg) or a posted `Card` element (`type: 'card'`) from `{ render }`.
   * Title lives on `card.title`; choose options on `card.options` / option buttons.
   */
  card: HumanSignalCard | CardElement;
  from?: string;
  ttlSeconds?: number;
  /** Novu subscriberId(s) allowed to settle. Omitted = conversation subscriber. */
  to?: string | string[];
};

export type Signal = MetadataSignal | TriggerSignal | HumanSignal;

/** The outcome of a tool call, reported back so it's saved in the conversation history. */
export type ToolResult = {
  /** Id of the tool call this result belongs to. */
  toolCallId: string;
  /** Name of the tool. */
  toolName?: string;
  /** What the tool returned (or the `execution-denied` marker for a denied call). */
  output: unknown;
  /** Optional human-readable summary shown in the conversation timeline. */
  preview?: string;
};

/** In-place edit of a previously posted agent message. Identified by platform message id. */
export interface EditPayload {
  messageId: string;
  content: ReplyContent;
}

/** An emoji reaction to be added to a platform message. */
export interface AddReactionPayload {
  messageId: string;
  emojiName: Emoji;
}

/** Delete a previously posted platform message. Removes the rendered message only — history is preserved. */
export interface DeleteMessagePayload {
  messageId: string;
}

/**
 * Per-turn typing/status control op sent on the reply contract.
 * - `{ status?: string }` — set/replace the status; omit `status` for the default "Thinking…".
 * - `'stop'` — clear the status for this turn.
 */
export type TypingOp = { status?: string } | 'stop';

/**
 * `ctx.typing` surface: a callable that sets/updates the status, plus `.stop()` to clear it.
 */
export type TypingControl = ((status?: string) => Promise<void>) & {
  stop: () => Promise<void>;
};

export interface AgentReplyPayload {
  conversationId: string;
  integrationIdentifier: string;
  reply?: ReplyContent;
  edit?: EditPayload;
  resolve?: { summary?: string };
  signals?: Signal[];
  toolResults?: ToolResult[];
  toolApprovalRequest?: ToolApprovalRequestPayload;
  addReactions?: AddReactionPayload[];
  deleteMessages?: DeleteMessagePayload[];
  typing?: TypingOp;
  /** Bridge reports a real turn failure; Novu delivers generic user copy. */
  error?: true;
}

/** Shape returned by /agents/:id/reply when a reply or edit was delivered. */
export interface SentMessageInfo {
  messageId: string;
  platformThreadId: string;
}
