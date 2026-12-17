import type { Adapter, CardElement, Emoji, Thread } from 'chat';

/** JSON object on the bridge wire (metadata, subscriber data, signal payloads). */
export type BridgeJsonObject = { [key: string]: BridgeJsonValue };
export type BridgeJsonValue = string | number | boolean | null | BridgeJsonValue[] | BridgeJsonObject;

// ---------------------------------------------------------------------------
// Adapter configuration
// ---------------------------------------------------------------------------

export interface NovuAdapterConfig {
  /**
   * Novu secret API key. Sent as `Authorization: ApiKey <apiKey>` on every ingest
   * POST to the derived events URL. Required.
   */
  apiKey: string;
  /** Agent identifier stamped on every outbound envelope. Required. */
  agentIdentifier: string;
  /**
   * Shared secret used to verify the HMAC signature (`novu-signature` header) on
   * every inbound bridge request. This is the Novu environment secret key that
   * Novu signs `AgentBridgeRequest` payloads with. Required.
   */
  bridgeSecret: string;
  /**
   * Base URL of the Novu API. The events ingest URL is *derived* from this
   * (`<apiBaseUrl>/v1/agents/events/ingest`) — inbound `replyUrl` / `eventsUrl`
   * are deliberately ignored so the apiKey can never be exfiltrated to an
   * attacker-controlled URL even if HMAC verification is misconfigured.
   *
   * @default 'https://api.novu.co'
   */
  apiBaseUrl?: string;
  /**
   * Reserved for the agent's bridge endpoint URL. The adapter does NOT register
   * it automatically — register the bridge via `npx novu dev`, the Novu Connect
   * tunnel, or the Novu dashboard. Accepted for forward compatibility.
   */
  bridgeUrl?: string;
  /**
   * How far (ms) a signed bridge request's timestamp may be from now, in the past or the future, before it is
   * rejected.
   * @default 300000 (5 minutes)
   */
  signatureToleranceMs?: number;
  /**
   * @deprecated Use `signatureToleranceMs`. The window now applies in both directions, so a timestamp up to this far
   * in the future is accepted too (it used to be 30 s).
   */
  maxSignatureAgeMs?: number;
  /**
   * Refuse requests signed only with the legacy `v1` signature. `v1` covers the timestamp and body but not the
   * method or URL, so a captured `v1` header can be replayed to another agent or event. Turn this on once your
   * Novu sends `v2`.
   *
   * Falls back to `NOVU_REQUIRE_SIGNATURE_V2=true`.
   * @default false
   */
  requireSignatureV2?: boolean;
  /** Injected fetch implementation (defaults to global `fetch`). Primarily for tests. */
  fetch?: typeof fetch;
}

// ---------------------------------------------------------------------------
// Bridge wire contract (mirrors @novu/framework AgentBridgeRequest)
// ---------------------------------------------------------------------------

export enum AgentEvent {
  ON_MESSAGE = 'onMessage',
  ON_MESSAGE_UPDATED = 'onMessageUpdated',
  ON_MESSAGE_DELETED = 'onMessageDeleted',
  ON_ACTION = 'onAction',
  ON_RESOLVE = 'onResolve',
  ON_REACTION = 'onReaction',
}

export interface AgentMessageAuthor {
  userId: string;
  fullName: string;
  userName: string;
  isBot: boolean | 'unknown';
  email?: string;
  isSystem?: boolean;
}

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

export interface AgentMessage {
  text: string;
  /** GFM rendering of the platform-formatted message (tables, bold, links); absent for plain prose. */
  markdown?: string;
  platformMessageId: string;
  author: AgentMessageAuthor;
  timestamp: string;
  attachments?: AgentAttachment[];
  replyTo?: AgentReplyToContext;
}

export interface AgentConversation {
  identifier: string;
  status: string;
  metadata: BridgeJsonObject;
  messageCount: number;
  createdAt: string;
  lastActivityAt: string;
}

export interface AgentSubscriber {
  subscriberId: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  avatar?: string;
  locale?: string;
  data?: BridgeJsonObject;
}

export interface AgentHistoryEntry {
  role: string;
  type: string;
  content: string;
  richContent?: BridgeJsonObject;
  senderName?: string;
  signalData?: { type: string; payload?: BridgeJsonObject };
  createdAt: string;
}

export interface AgentAction {
  id: string;
  value?: string;
  sourceMessageId?: string;
}

export interface AgentReaction {
  messageId: string;
  emoji: { name: string };
  added: boolean;
  message: AgentMessage | null;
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
  /** Platform-native Message-ID of the message that started this email thread. */
  rootMessageId?: string;
}

export interface AgentPlatformContext {
  threadId: string;
  channelId: string;
  isDM: boolean;
  message?: unknown;
  email?: AgentEmailContext;
}

/** Workflow trigger recipient (mirrors @novu/shared TriggerRecipientsPayload). */
export type TriggerRecipientSubscriber = string | { subscriberId: string };

export type TriggerRecipientTopic = { type: string; topicKey: string };

export type TriggerRecipientsPayload =
  | TriggerRecipientSubscriber
  | TriggerRecipientTopic
  | Array<TriggerRecipientSubscriber | TriggerRecipientTopic>;

export interface AgentBridgeRequest {
  version: number;
  timestamp: string;
  deliveryId: string;
  event: string;
  agentId: string;
  replyUrl: string;
  conversationId: string;
  integrationIdentifier: string;
  action: AgentAction | null;
  message: AgentMessage | null;
  previousMessage?: AgentMessage | null;
  reaction: AgentReaction | null;
  conversation: AgentConversation;
  subscriber: AgentSubscriber | null;
  history: AgentHistoryEntry[];
  platform: string;
  platformContext: AgentPlatformContext;
}

// ---------------------------------------------------------------------------
// Reply wire contract (mirrors @novu/framework AgentReplyPayload)
// ---------------------------------------------------------------------------

export interface ReplyFileRef {
  filename: string;
  mimeType?: string;
  data?: string;
  url?: string;
}

export interface ReplyContent {
  markdown?: string;
  card?: CardElement;
  files?: ReplyFileRef[];
}

export interface EditPayload {
  messageId: string;
  content: ReplyContent;
}

export interface AddReactionPayload {
  messageId: string;
  emojiName: Emoji | string;
}

export type MetadataSignal =
  | { type: 'metadata'; action: 'set'; key: string; value: BridgeJsonValue }
  | { type: 'metadata'; action: 'delete'; key: string }
  | { type: 'metadata'; action: 'clear' };

export type TriggerSignal = {
  type: 'trigger';
  workflowId: string;
  to?: TriggerRecipientsPayload;
  payload?: BridgeJsonObject;
};

export type Signal = MetadataSignal | TriggerSignal;

export interface QuoteReplyContext {
  messageId: string;
}

export interface AgentReplyPayload {
  conversationId: string;
  integrationIdentifier: string;
  reply?: ReplyContent;
  edit?: EditPayload;
  resolve?: { summary?: string };
  signals?: Signal[];
  addReactions?: AddReactionPayload[];
  quoteReply?: QuoteReplyContext;
}

/** Shape returned by `/agents/:id/reply` when a reply or edit was delivered. */
export interface SentMessageInfo {
  messageId: string;
  platformThreadId: string;
}

// ---------------------------------------------------------------------------
// Adapter-internal types
// ---------------------------------------------------------------------------

/** Decoded thread identity. Packed into / out of the opaque thread id string. */
export interface NovuThreadId {
  platform: string;
  integrationIdentifier: string;
  conversationId: string;
  isDM: boolean;
}

/** Novu history fields preserved on messages reconstructed from bridge history. */
export interface NovuHistoryFields {
  role: string;
  type: string;
  richContent?: BridgeJsonObject;
  signalData?: { type: string; payload?: BridgeJsonObject };
}

/** Platform-native raw message carried on `RawMessage.raw` / `platformContext.message`. */
export interface NovuRawMessage {
  id: string;
  text: string;
  markdown?: string;
  author: AgentMessageAuthor;
  timestamp: string;
  attachments?: AgentAttachment[];
  conversationId: string;
  integrationIdentifier: string;
  platform: string;
  replyTo?: AgentReplyToContext;
  /** Set when this message was built from Novu conversation history. */
  history?: NovuHistoryFields;
}

/** Cached snapshot of the latest bridge request for a thread (for fetchThread/fetchMessages). */
export interface ThreadSnapshot {
  history: AgentHistoryEntry[];
  conversation: AgentConversation;
  subscriber: AgentSubscriber | null;
  platform: string;
  platformContext: AgentPlatformContext;
  /** Inbound `AgentBridgeRequest.deliveryId`. Used as outbox `turnId`. */
  deliveryId?: string;
}

/** Opt-in, Novu-only context surfaced via `getNovuContext(thread)`. */
export interface NovuContext {
  /** Novu platform this thread arrived on (e.g. `'slack'`, `'whatsapp'`). */
  readonly platform: string;
  /**
   * The Novu subscriber for this conversation, with the full rich profile
   * (`email`, `phone`, `avatar`, `locale`, custom `data`). Resolved from the
   * cached bridge snapshot for the thread; `null` if no snapshot is cached yet
   * (e.g. before the first inbound message) or the conversation has no
   * subscriber. For just the portable identity fields, prefer the SDK-native
   * `adapter.getUser(userId)` / `message.author`.
   */
  getSubscriber(): Promise<AgentSubscriber | null>;
  /**
   * Live Novu conversation state for this thread (status, metadata, messageCount,
   * timestamps). Resolved from the cached bridge snapshot.
   */
  getConversation(): Promise<AgentConversation | null>;
  /**
   * Full Novu conversation history as delivered on the bridge — the best source
   * for LLM context (`role`, `content`, `richContent`, `signalData`). Prefer this
   * over iterating `fetchMessages` when you need the canonical Novu transcript.
   */
  getHistory(): Promise<AgentHistoryEntry[]>;
  /**
   * Inbound email routing metadata when `platform === 'email'` (domain, route,
   * rootMessageId for threading). `null` on other platforms or when absent.
   */
  getEmailContext(): Promise<AgentEmailContext | null>;
  /** Read a key from the current `conversation.metadata` snapshot. */
  getMetadata(key: string): Promise<unknown>;
  /** Trigger a Novu workflow for this conversation's subscriber (or explicit recipients). */
  trigger(workflowId: string, opts?: { to?: TriggerRecipientsPayload; payload?: BridgeJsonObject }): Promise<void>;
  /** Persist a key/value into `conversation.metadata`. */
  setMetadata(key: string, value: BridgeJsonValue): Promise<void>;
  /** Delete a key from `conversation.metadata`. */
  deleteMetadata(key: string): Promise<void>;
  /** Reset `conversation.metadata` to `{}`. */
  clearMetadata(): Promise<void>;
  /** Mark the conversation resolved, with an optional summary. */
  resolve(summary?: string): Promise<void>;
}

/**
 * Consumer-facing adapter type — widened to the base `Adapter` so instances are
 * assignable to `new Chat({ adapters: { novu } })` without generic variance errors.
 */
export type NovuAdapter = Adapter;

/** Adapter with Novu-specific thread/message generics (implementation / advanced use). */
export type NovuTypedAdapter = Adapter<NovuThreadId, NovuRawMessage>;

/** Subset of the adapter surface `getNovuContext` needs — avoids a circular import. */
export interface NovuContextSource {
  emitSignals(threadId: string, signals: Signal[]): Promise<void>;
  emitResolve(threadId: string, summary?: string): Promise<void>;
  decodeThreadId(threadId: string): NovuThreadId;
  getSnapshot(threadId: string): Promise<ThreadSnapshot | null>;
}

export type AdapterThread = Thread;
