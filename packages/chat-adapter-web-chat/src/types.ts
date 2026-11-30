/** A context payload as the customer signed it: each type maps to an id, or to an id with data. */
export type WebChatSignedContext = Partial<Record<string, string | { id: string; data?: Record<string, unknown> }>>;

export type WebChatSession = {
  subscriberId: string;
  environmentId: string;
  organizationId: string;
  contextKeys?: string[];
  /** Set exactly for subscriber token sessions: the context the token signed, `{}` when it signed none. */
  signedContext: WebChatSignedContext | null;
};

export type WebChatDeliverMessageParams = {
  threadId: string;
  content: string;
  richContent?: Record<string, unknown>;
  /**
   * Caller-supplied idempotent message id (embedded in the postable message by
   * callers that saw `supportsClientMessageIds`). Delivery uses it as the
   * platform message id; absent → delivery mints one.
   */
  messageId?: string;
};

export type WebChatDeliverMessageResult = {
  id: string;
  threadId: string;
};

export type WebChatEditMessageParams = {
  threadId: string;
  messageId: string;
  content: string;
  richContent?: Record<string, unknown>;
};

export type WebChatStreamMessageParams = {
  threadId: string;
  textStream: AsyncIterable<string>;
};

export type WebChatDeleteMessageParams = {
  threadId: string;
  messageId: string;
};

export type WebChatStartTypingParams = {
  threadId: string;
  status?: string;
};

export type WebChatAuthorizeResumeParams = {
  conversationId: string;
  session: WebChatSession;
};

export type WebChatAcceptLimitBlockReason = 'agents' | 'channels' | 'conversations';

export type WebChatAcceptLimitBlock = {
  reason: WebChatAcceptLimitBlockReason;
  message: string;
};

export type WebChatCheckAcceptLimitsParams = {
  session: WebChatSession;
  /** `true` when the client did not supply a resume conversation id. */
  isNewThread: boolean;
  /** Authorized resume id; omitted for brand-new threads. */
  conversationId?: string;
};

export type WebChatClaimInboundParams = {
  session: WebChatSession;
  /** Client `msg_*` or `idem_*`. */
  key: string;
  conversationId: string;
};

export type WebChatInboundClaimResult =
  | { outcome: 'acquired'; conversationId: string; claimToken: string }
  | { outcome: 'duplicate'; conversationId: string; messageId?: string }
  | { outcome: 'in_progress'; conversationId: string }
  | { outcome: 'unavailable' };

export type WebChatAdapterConfig = {
  userName?: string;
  verifySession: (request: Request) => Promise<WebChatSession | null>;
  /**
   * When the client supplies a conversation id, Nest ACL decides whether that
   * thread may be resumed (participant + web_chat + agent). Denied → adapter 404.
   */
  authorizeResume?: (params: WebChatAuthorizeResumeParams) => Promise<boolean>;
  /**
   * Sync plan-limit gate before minting a conversation id or dispatching the turn.
   * When blocked, the adapter returns HTTP 402 with `{ reason, message }`.
   */
  checkAcceptLimits?: (params: WebChatCheckAcceptLimitsParams) => Promise<WebChatAcceptLimitBlock | null>;
  /**
   * Atomic accept gate. `key` is `msg_*` or `idem_*`.
   * `duplicate` acks without dispatch. `in_progress` / `unavailable` do not dispatch.
   */
  claimInbound?: (params: WebChatClaimInboundParams) => Promise<WebChatInboundClaimResult>;
  /** Drop this request's in-flight lock after dispatch fails. Compare-and-delete. */
  releaseInbound?: (params: WebChatClaimInboundParams & { claimToken: string }) => Promise<void>;
  /** Cache successful accept and release the in-flight lock (24h replay window). */
  completeInbound?: (params: WebChatClaimInboundParams & { claimToken: string; messageId?: string }) => Promise<void>;
  deliverMessage: (params: WebChatDeliverMessageParams) => Promise<WebChatDeliverMessageResult>;
  editMessage: (params: WebChatEditMessageParams) => Promise<WebChatDeliverMessageResult>;
  /** Live-only preview, resolved with its id. If `textStream` throws, removes the preview and rejects. */
  streamMessage: (params: WebChatStreamMessageParams) => Promise<WebChatDeliverMessageResult>;
  deleteMessage: (params: WebChatDeleteMessageParams) => Promise<void>;
  /** Live typing egress — Nest emits an ephemeral `channel.typing` envelope. */
  startTyping: (params: WebChatStartTypingParams) => Promise<void>;
};

/** Thread id is the durable conversation identifier (`conv_<shortId>`). */
export type WebChatThreadId = {
  conversationId: string;
};

export type WebChatRawMessage = {
  id: string;
  text: string;
  subscriberId: string;
  createdAt: string;
  contextKeys?: string[];
  signedContext?: WebChatSignedContext | null;
  /** Sanitized client per-message metadata (scalar values only). */
  metadata?: Record<string, string | number | boolean | null>;
};

export type WebChatRequestBody = {
  agentId?: string;
  /** HMAC of `agentId`; required when web-chat Security HMAC is enabled. */
  agentHash?: string;
  /** Exactly one of `text` | `actionId` per request. */
  text?: string;
  /** Interactive / approval button id (e.g. `tool-approval:approve:…`). XOR with `text`. */
  actionId?: string;
  /**
   * Platform message id of the clicked card/button.
   * Required with non-approval `actionId`; optional for approval action ids (headless).
   */
  sourceMessageId?: string;
  /** Optional button/select value alongside `actionId`. */
  value?: string;
  /** Resume an existing conversation (`conv_*`). Alias of `conversationIdentifier`. */
  id?: string;
  /** Preferred resume field (NV-8441); same semantics as `id`. */
  conversationIdentifier?: string;
  /**
   * Reserved: client idempotency key (`msg_<shortId>`).
   * When valid, used as the platform message id for idempotent accepts/retries.
   */
  messageId?: string;
  /** Client idempotency key for action accepts (`idem_<shortId>`). */
  idempotencyKey?: string;
  /** Per-message client metadata; sanitized to a flat scalar map before reaching the agent. */
  metadata?: unknown;
};
