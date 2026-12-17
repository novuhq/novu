import { isIP } from 'node:net';
import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  bridgeSigningScope,
  GetDecryptedSecretKey,
  GetDecryptedSecretKeyCommand,
  isNovuTlsEnabled,
  nextSigningKeyOrder,
  orderSigningKeys,
  PinoLogger,
  readAuditRequestOrigin,
  rememberAcceptedSigningKey,
} from '@novu/application-generic';
import { signNovuRequest } from '@novu/bridge-signature';
import type { WebChatRawMessage } from '@novu/chat-adapter-web-chat';
import { ConversationActivityEntity, ConversationEntity, SubscriberEntity } from '@novu/dal';
import type {
  AgentAction,
  AgentContextPayload,
  AgentConversation,
  AgentHistoryEntry,
  AgentHumanResponse,
  AgentMessage,
  AgentNotification,
  AgentPlatformContext,
  AgentReaction,
  AgentSubscriber,
} from '@novu/framework';
import type { AgentBridgeRequest, AgentPlatformEventBridgeRequest } from '@novu/framework/internal';
import { AgentEventEnum, HttpHeaderKeysEnum, HttpQueryKeysEnum, PostActionEnum } from '@novu/framework/internal';
import type { AuditRequestOrigin } from '@novu/shared';
import { type SafeOutboundStreamResponse, safeOutboundStreamRequest } from '@novu/shared/utils/safe-outbound-http';
import {
  assertSafeOutboundUrl,
  resolvePublicAddresses,
  SsrfBlockedError,
} from '@novu/shared/utils/ssrf-url-validation';
import type { Message, Root } from 'chat';
import { ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { AGENT_TURN_ORIGIN_FIELD, isSignedForNovuOwnBridge } from '../../novu-agents-bridge/agent-turn-origin';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { captureAgentException, captureAgentWarning } from '../../shared/errors/capture-agent-sentry';
import { buildAgentApiRootUrl } from '../../shared/util/agent-api-root-url';
import { esmImport } from '../../shared/util/esm-import';
import { AgentAttachmentStorage, type StoredAttachment } from '../conversation/agent-attachment-storage.service';
import { AgentConversationService } from '../conversation/agent-conversation.service';
import {
  resolveInboundReplyTo,
  type WorkflowOriginData,
  type WorkflowOriginSnapshot,
} from '../ingress/workflow-origin.helpers';
import { type ActiveAgentTurn, AgentTurnAbortStore } from './agent-turn-abort.store';

const MAX_RETRIES = 2;
/** Bridges send an SSE comment every 15s while a turn runs, so a longer silence means the bridge is gone. */
const LIVE_REPLY_IDLE_TIMEOUT_MS = 60_000;

/**
 * True for `https://` URLs whose host is loopback (`localhost`, `*.localhost`,
 * `127.x/8` IPv4 literals, `::1`). In local dev these are served by a TLS proxy
 * with a private CA (e.g. portless's `https://api.novu.localhost`) that a
 * customer's bridge process does not trust, so they must not be handed out as
 * reply origins. The `127.` prefix is only honored for actual IPv4 literals —
 * a DNS name like `127.cdn.example.com` is not loopback.
 */
function isLoopbackHttpsUrl(rawUrl: string): boolean {
  try {
    const { protocol, hostname } = new URL(rawUrl);
    if (protocol !== 'https:') {
      return false;
    }

    if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
      return true;
    }

    if (hostname === '::1' || hostname === '[::1]') {
      return true;
    }

    return isIP(hostname) === 4 && hostname.startsWith('127.');
  } catch {
    return false;
  }
}

/**
 * Agent bridge replyUrl origin: prefer AGENT_API_HOSTNAME / API_ROOT_URL, else
 * localhost on PORT. When the origin comes from the ambient API_ROOT_URL and is
 * loopback HTTPS, it is downgraded to the API's own plain-HTTP port — a bridge
 * on the same machine can reach it directly, and TLS (with its untrusted
 * private dev CA) never enters the picture. An explicit AGENT_API_HOSTNAME is
 * trusted verbatim so unusual self-host topologies keep full control.
 *
 * Under NOVU_TLS_ENABLED there is no plain-HTTP port to fall back to and the
 * operator's CA is trusted deployment-wide, so the downgrade is skipped.
 */
function resolveAgentReplyApiOrigin(): string {
  const port = process.env.PORT || '3000';
  const tlsEnabled = isNovuTlsEnabled();
  const localOrigin = tlsEnabled ? `https://localhost:${port}` : `http://localhost:${port}`;

  let rootUrl: string;
  try {
    rootUrl = buildAgentApiRootUrl();
  } catch {
    return localOrigin;
  }

  if (process.env.AGENT_API_HOSTNAME?.trim()) {
    return rootUrl;
  }

  if (!tlsEnabled && isLoopbackHttpsUrl(rootUrl)) {
    return localOrigin;
  }

  return rootUrl;
}
const RETRY_BASE_DELAY_MS = 500;
const AGENTS_STORAGE_FOLDER = 'agents';
const ATTACHMENT_SIGNING_CONCURRENCY = 4;

interface AttachmentSigningContext {
  organizationId: string;
  environmentId: string;
  conversationId: string;
  platform?: ResolvedAgentConfig['platform'];
  platformThreadId?: string;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  });

  await Promise.all(workers);

  return results;
}

export interface BridgeReaction {
  emoji: string;
  added: boolean;
  messageId: string;
  sourceMessage?: Message;
  sourceMessageStoredAttachments?: StoredAttachment[];
}

export interface AgentExecutionParams {
  event: AgentEventEnum;
  config: ResolvedAgentConfig;
  conversation: ConversationEntity;
  subscriber: SubscriberEntity | null;
  message: Message | null;
  previousMessage?: Message | null;
  platformContext: AgentPlatformContext;
  /** Trusted connect-time context resolved from the inbound channel connection; forwarded as `ctx.context`. */
  context?: AgentContextPayload | null;
  workflowOrigin?: WorkflowOriginSnapshot | null;
  /**
   * Per-context bridge URL override resolved from the connect-time context. Takes precedence over the
   * agent's default `bridgeUrl` (but not the active dev bridge). Re-validated by the SSRF guard on
   * every send attempt.
   */
  bridgeUrlOverride?: string;
  action?: AgentAction;
  reaction?: BridgeReaction;
  humanResponse?: AgentHumanResponse | null;
  storedAttachments?: StoredAttachment[];
  /** Distinguishes edit/delete deliveries that reuse the same platform message id. */
  deliveryRevision?: string;
  platformThreadId?: string;
  /** Called after all retries are exhausted and the bridge remains unreachable. */
  onBridgeFailure?: (error: Error) => Promise<void>;
  /** When set, the bridge is asked for SSE; an SSE response body is handed here instead of being discarded. */
  onEventStream?: (body: Readable) => void;
  /** Set on `onAbort`: the turn the user stopped, forwarded as `ctx.abortedTurn`. */
  abortedTurn?: ActiveAgentTurn;
}

/** Turns a user can stop. Novu's own follow-ups (`onResolve`, `onAbort`) never become the active turn. */
function isStoppableTurn(event: AgentEventEnum): boolean {
  return event !== AgentEventEnum.ON_RESOLVE && event !== AgentEventEnum.ON_ABORT;
}

function bridgeHandlesOnAbort(headers: SafeOutboundStreamResponse['headers']): boolean {
  const handledEvents = headers[HttpHeaderKeysEnum.NOVU_FRAMEWORK_AGENT_EVENTS];
  if (typeof handledEvents !== 'string') {
    return false;
  }

  return handledEvents.split(',').some((handledEvent) => handledEvent.trim() === AgentEventEnum.ON_ABORT);
}

/** A bridge URL with the query params Novu set on it, which the signature covers. */
interface BridgeTarget {
  url: URL;
  signedParams: readonly string[];
}

function signAgentEventRequest(secretKeys: readonly string[], target: BridgeTarget, body: string): Promise<string> {
  return signNovuRequest({ secretKeys, request: { method: 'POST', ...target, body } });
}

export class NoBridgeUrlError extends Error {
  constructor(agentIdentifier: string) {
    super(`No bridge URL configured for agent ${agentIdentifier}`);
    this.name = 'NoBridgeUrlError';
  }
}

@Injectable()
export class BridgeExecutorService {
  constructor(
    private readonly getDecryptedSecretKey: GetDecryptedSecretKey,
    private readonly logger: PinoLogger,
    private readonly attachmentStorage: AgentAttachmentStorage,
    private readonly conversationService: AgentConversationService,
    private readonly turnAbortStore: AgentTurnAbortStore
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async prepareSignedBridgeRequest(params: AgentExecutionParams): Promise<{
    bridgeUrl: string;
    payload: Awaited<ReturnType<BridgeExecutorService['buildPayload']>>;
    body: string;
    signatureHeader: string;
  }> {
    const agentIdentifier = params.config.agentIdentifier;
    const target = this.resolveBridgeUrl(params.config, agentIdentifier, params.event, params.bridgeUrlOverride);
    if (!target) {
      throw new NoBridgeUrlError(agentIdentifier);
    }

    const bridgeUrl = target.url.toString();

    const secretKeys = await this.getDecryptedSecretKey.executeAll(
      GetDecryptedSecretKeyCommand.create({
        environmentId: params.config.environmentId,
        organizationId: params.config.organizationId,
      })
    );
    const payload = this.withPersonOrigin(await this.buildPayload(params), params, secretKeys);
    const signingKeys = orderSigningKeys(bridgeSigningScope(params.config.environmentId, bridgeUrl), secretKeys);
    const body = JSON.stringify(payload);

    return {
      bridgeUrl,
      payload,
      body,
      signatureHeader: await signAgentEventRequest(signingKeys, target, body),
    };
  }

  async execute(params: AgentExecutionParams): Promise<void> {
    const agentIdentifier = params.config.agentIdentifier;

    try {
      const { config, event } = params;

      const target = this.resolveBridgeUrl(config, agentIdentifier, event, params.bridgeUrlOverride);
      if (!target) {
        throw new NoBridgeUrlError(agentIdentifier);
      }

      const secretKeys = await this.getDecryptedSecretKey.executeAll(
        GetDecryptedSecretKeyCommand.create({
          environmentId: config.environmentId,
          organizationId: config.organizationId,
        })
      );

      const payload = this.withPersonOrigin(await this.buildPayload(params), params, secretKeys);
      const { onEventStream } = params;
      const conversationId = String(params.conversation._id);
      const stoppable = isStoppableTurn(event);

      // Recorded before the bridge is called, so a Stop clicked right after Send already finds the turn.
      if (stoppable) {
        await this.turnAbortStore.setActiveTurn(conversationId, {
          turnId: payload.deliveryId,
          ...(params.message?.id ? { platformMessageId: params.message.id } : {}),
        });
      }

      const signingScope = bridgeSigningScope(config.environmentId, target.url.toString());

      this.fireWithRetries(target, payload, secretKeys, signingScope, agentIdentifier, !!onEventStream)
        .then((response) => {
          if (stoppable && bridgeHandlesOnAbort(response.headers)) {
            void this.turnAbortStore.markBridgeHandlesOnAbort(conversationId, payload.deliveryId);
          }

          const isEventStream = String(response.headers['content-type'] ?? '').startsWith('text/event-stream');
          if (onEventStream && isEventStream) {
            onEventStream(response.body);
          } else {
            response.body.resume();
          }
        })
        .catch((err) => {
          // `onAbort` is best-effort: the turn it follows is already stopped whether or not the bridge takes it.
          if (event === AgentEventEnum.ON_ABORT) {
            this.logger.warn(err, `[agent:${agentIdentifier}] Bridge did not take the onAbort event`);

            return;
          }

          this.logger.error(err, `[agent:${agentIdentifier}] Bridge delivery failed after ${MAX_RETRIES + 1} attempts`);
          captureAgentException(err, {
            component: 'bridge-executor',
            operation: 'bridge-delivery',
            agentIdentifier,
          });
          params.onBridgeFailure?.(err instanceof Error ? err : new Error(String(err))).catch((callbackErr) => {
            this.logger.warn(callbackErr, `[agent:${agentIdentifier}] onBridgeFailure callback threw`);
            captureAgentWarning(callbackErr, {
              component: 'bridge-executor',
              operation: 'on-bridge-failure-callback',
              agentIdentifier,
            });
          });
        });
    } catch (err) {
      if (err instanceof NoBridgeUrlError) {
        throw err;
      }

      this.logger.error(err, `[agent:${agentIdentifier}] Bridge setup failed — skipping bridge call`);
      captureAgentException(err, {
        component: 'bridge-executor',
        operation: 'bridge-setup',
        agentIdentifier,
      });
    }
  }

  /**
   * Sends one platform event to the bridge as `onPlatformEvent`. At most once: a failed delivery is logged, not
   * retried, because a late unfurl or a repeated side effect is worse than a missed one.
   */
  async deliverPlatformEvent(
    config: ResolvedAgentConfig,
    platformEvent: AgentPlatformEventBridgeRequest['platformEvent']
  ): Promise<void> {
    const agentIdentifier = config.agentIdentifier;
    const target = this.resolveBridgeUrl(config, agentIdentifier, AgentEventEnum.ON_PLATFORM_EVENT);
    if (!target) {
      return;
    }

    try {
      const secretKeys = await this.getDecryptedSecretKey.executeAll(
        GetDecryptedSecretKeyCommand.create({
          environmentId: config.environmentId,
          organizationId: config.organizationId,
        })
      );

      const payload: AgentPlatformEventBridgeRequest = {
        version: 1,
        timestamp: new Date().toISOString(),
        deliveryId: `${config.agentId}:${config.integrationIdentifier}:${AgentEventEnum.ON_PLATFORM_EVENT}:${platformEvent.id}`,
        event: AgentEventEnum.ON_PLATFORM_EVENT,
        agentId: agentIdentifier,
        integrationIdentifier: config.integrationIdentifier,
        platform: config.platform,
        apiUrl: resolveAgentReplyApiOrigin(),
        platformEvent,
      };

      const response = await this.fireWithRetries(
        target,
        payload,
        secretKeys,
        bridgeSigningScope(config.environmentId, target.url.toString()),
        agentIdentifier,
        false,
        0
      );
      response.body.resume();
    } catch (err) {
      this.logger.warn(
        {
          err,
          agentIdentifier,
          platform: config.platform,
          platformEventType: platformEvent.type,
          platformEventId: platformEvent.id,
        },
        `[agent:${agentIdentifier}] Bridge did not take the platform event`
      );
      captureAgentWarning(err, {
        component: 'bridge-executor',
        operation: 'platform-event-delivery',
        agentIdentifier,
      });
    }
  }

  private async fireWithRetries(
    target: BridgeTarget,
    payload: AgentBridgeRequest | AgentPlatformEventBridgeRequest,
    secretKeys: readonly string[],
    signingScope: string,
    agentIdentifier: string,
    streamReply: boolean,
    maxRetries = MAX_RETRIES
  ): Promise<SafeOutboundStreamResponse> {
    let lastError: Error | undefined;
    const accept = streamReply ? 'text/event-stream, application/json' : 'application/json';
    let signingKeys = orderSigningKeys(signingScope, secretKeys);
    let keyOrderChanged = false;
    const url = target.url.toString();
    const body = JSON.stringify(payload);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      await this.assertBridgeUrlIsSafe(url);

      // HMAC is computed and attached only after the destination has been
      // validated, so a blocked URL never sees the signed payload.
      const signatureHeader = await signAgentEventRequest(signingKeys, target, body);

      try {
        const response = await safeOutboundStreamRequest({
          url,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept,
            // Must match HttpHeaderKeysEnum.NOVU_SIGNATURE — the framework SDK reads
            // this exact header to verify the HMAC. Sending any other name (e.g.
            // `x-novu-signature`) silently disables signature verification on the
            // bridge and lets a forged AgentBridgeRequest exfiltrate the secret key
            // via an attacker-controlled `replyUrl`.
            [HttpHeaderKeysEnum.NOVU_SIGNATURE]: signatureHeader,
          },
          body,
          idleTimeoutMs: LIVE_REPLY_IDLE_TIMEOUT_MS,
        });

        if (response.statusCode >= 200 && response.statusCode < 300) {
          if (keyOrderChanged) {
            rememberAcceptedSigningKey(signingScope, signingKeys[0]);
          }

          return response;
        }

        response.body.resume();
        lastError = new Error(`Bridge returned ${response.statusCode}: ${response.statusMessage}`);
        this.logger.warn(
          `[agent:${agentIdentifier}] Bridge call attempt ${attempt + 1} failed: ${response.statusCode}`
        );

        /*
         * During a key rotation a bridge on an older SDK verifies only the first
         * `v1` and answers 401 when it already uses the other key. The retry that
         * follows anyway puts another active key first. A 401 means the bridge
         * did not process the request, so this adds no request and no risk.
         */
        if (response.statusCode === 401 && signingKeys.length > 1) {
          signingKeys = nextSigningKeyOrder(signingKeys);
          keyOrderChanged = true;
        }
      } catch (err) {
        lastError = this.retryableError(err, streamReply);
        this.logger.warn(
          `[agent:${agentIdentifier}] Bridge call attempt ${attempt + 1} network error: ${lastError.message}`
        );
      }

      if (attempt < maxRetries) {
        await this.delay(RETRY_BASE_DELAY_MS * 2 ** attempt);
      }
    }

    throw lastError ?? new Error('Bridge call failed');
  }

  /**
   * Pre-flight URL syntax/scheme/host check on every attempt. The follow-up
   * safeOutboundStreamRequest call performs the connect-time DNS guard and
   * re-validates every redirect target.
   */
  private async assertBridgeUrlIsSafe(url: string): Promise<void> {
    try {
      assertSafeOutboundUrl(url);
      await resolvePublicAddresses(new URL(url).hostname);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw new Error(`Bridge URL blocked by SSRF protection: ${err.message}`);
      }
      throw err;
    }
  }

  private retryableError(err: unknown, streamReply: boolean): Error {
    if (err instanceof SsrfBlockedError) {
      throw new Error(`Bridge URL blocked by SSRF protection: ${err.message}`);
    }

    const error = err instanceof Error ? err : new Error(String(err));
    // A host that buffers the SSE response holds its headers while the turn runs; a retry would run it twice.
    if (streamReply && (err as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
      throw error;
    }

    return error;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  /** Host only (no path/query) so override routing can be diagnosed without logging a full URL. */
  private safeHost(rawUrl: string): string {
    try {
      return new URL(rawUrl).host;
    } catch {
      return 'invalid-url';
    }
  }

  /**
   * A message or a click a person sends in web chat to one of Novu's own agents carries the IP address and browser of
   * their request to the chat, so the Copilot's changes are recorded with them. No other bridge gets them, and neither
   * does a turn that a platform's webhook starts, such as Slack's, or one Novu starts itself, such as `onResolve`.
   */
  private withPersonOrigin<T extends AgentBridgeRequest>(
    payload: T,
    params: AgentExecutionParams,
    secretKeys: readonly string[]
  ): T & { [AGENT_TURN_ORIGIN_FIELD]?: AuditRequestOrigin } {
    const isSentByThePerson = params.event === AgentEventEnum.ON_MESSAGE || params.event === AgentEventEnum.ON_ACTION;

    if (
      !isSentByThePerson ||
      params.config.platform !== AgentPlatformEnum.WEB_CHAT ||
      !isSignedForNovuOwnBridge(secretKeys)
    ) {
      return payload;
    }

    const origin = readAuditRequestOrigin();

    return Object.keys(origin).length > 0 ? { ...payload, [AGENT_TURN_ORIGIN_FIELD]: origin } : payload;
  }

  private resolveBridgeUrl(
    config: ResolvedAgentConfig,
    agentIdentifier: string,
    event: AgentEventEnum,
    bridgeUrlOverride?: string
  ): BridgeTarget | null {
    let baseUrl: string | undefined;

    // Precedence: active dev bridge (local development) > per-context override > agent default.
    if (config.devBridgeActive && config.devBridgeUrl) {
      baseUrl = config.devBridgeUrl;
    } else if (bridgeUrlOverride) {
      baseUrl = bridgeUrlOverride;
      this.logger.info(
        { agentIdentifier, bridgeHost: this.safeHost(bridgeUrlOverride) },
        `[agent:${agentIdentifier}] Routing bridge call to per-context bridge URL override`
      );
    } else if (config.bridgeUrl) {
      baseUrl = config.bridgeUrl;
    }

    if (!baseUrl) {
      this.logger.warn(`[agent:${agentIdentifier}] No bridge URL configured on agent, skipping bridge call`);

      return null;
    }

    const params: Record<string, string> = {
      [HttpQueryKeysEnum.ACTION]: PostActionEnum.AGENT_EVENT,
      [HttpQueryKeysEnum.AGENT_ID]: agentIdentifier,
      [HttpQueryKeysEnum.EVENT]: event,
    };
    const url = new URL(baseUrl);
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, value);
    }

    return { url, signedParams: Object.keys(params) };
  }

  private async buildPayload(params: AgentExecutionParams): Promise<AgentBridgeRequest> {
    const { event, config, conversation, subscriber, message, platformContext, action, reaction, humanResponse } =
      params;
    const agentIdentifier = config.agentIdentifier;

    const history = await this.loadHistory(
      config.environmentId,
      conversation._id,
      agentIdentifier,
      config.organizationId
    );

    const apiOrigin = resolveAgentReplyApiOrigin();
    const replyUrl = `${apiOrigin}/v1/agents/${agentIdentifier}/reply`;

    const timestamp = new Date().toISOString();

    let deliveryId: string;
    if (message?.id && event === AgentEventEnum.ON_MESSAGE) {
      deliveryId = `${conversation._id}:${message.id}`;
    } else if (message?.id) {
      deliveryId = `${conversation._id}:${event}:${message.id}:${params.deliveryRevision ?? timestamp}`;
    } else if (action) {
      deliveryId = `${conversation._id}:${event}:${action.id}:${timestamp}`;
    } else if (reaction) {
      deliveryId = `${conversation._id}:${event}:${reaction.messageId}:${timestamp}`;
    } else if (humanResponse) {
      deliveryId = `${conversation._id}:${event}:${humanResponse.interactionId}:${timestamp}`;
    } else if (params.abortedTurn) {
      deliveryId = `${conversation._id}:${event}:${params.abortedTurn.turnId}`;
    } else {
      deliveryId = `${conversation._id}:${event}`;
    }

    const payload: AgentBridgeRequest = {
      version: 1,
      timestamp,
      deliveryId,
      event,
      agentId: agentIdentifier,
      replyUrl,
      eventsUrl: `${apiOrigin}/v1/agents/events/ingest`,
      conversationId: conversation._id,
      integrationIdentifier: config.integrationIdentifier,
      message: message
        ? await this.mapMessage(message, params.storedAttachments, {
            organizationId: config.organizationId,
            environmentId: config.environmentId,
            conversationId: conversation._id,
            platform: config.platform,
            platformThreadId: params.platformThreadId,
          })
        : null,
      previousMessage: params.previousMessage
        ? await this.mapMessage(params.previousMessage, undefined, {
            organizationId: config.organizationId,
            environmentId: config.environmentId,
            conversationId: conversation._id,
            platform: config.platform,
            platformThreadId: params.platformThreadId,
          })
        : null,
      conversation: this.mapConversation(conversation),
      subscriber: this.mapSubscriber(subscriber),
      subscriberAccess: config.subscriberAccess,
      context: params.context ?? null,
      notification: params.workflowOrigin ? mapWorkflowOriginToNotification(params.workflowOrigin.data) : null,
      history: await this.mapHistory(history),
      platform: config.platform,
      platformContext,
      action: action ?? null,
      reaction: reaction ? await this.mapReaction(reaction, config, conversation, params.platformThreadId) : null,
      humanResponse: humanResponse ?? null,
      ...(params.abortedTurn
        ? {
            abortedTurn: {
              turnId: params.abortedTurn.turnId,
              ...(params.abortedTurn.platformMessageId
                ? { platformMessageId: params.abortedTurn.platformMessageId }
                : {}),
            },
          }
        : {}),
    };

    return payload;
  }

  /** Fail-soft: a history read error must not drop the bridge delivery — send the event with empty history. */
  private async loadHistory(
    environmentId: string,
    conversationId: string,
    agentIdentifier: string,
    organizationId: string
  ): Promise<ConversationActivityEntity[]> {
    try {
      const page = await this.conversationService.listForView({
        view: 'agent_handoff',
        environmentId,
        organizationId,
        conversationId,
      });

      return page.data;
    } catch (err) {
      this.logger.warn(err, `[agent:${agentIdentifier}] Failed to load conversation history; continuing without it`);
      captureAgentWarning(err, {
        component: 'bridge-executor',
        operation: 'load-history',
        agentIdentifier,
      });

      return [];
    }
  }

  /**
   * GFM rendering of the adapter-parsed `formatted` AST, so platform structure that `text`
   * flattens (Slack table blocks, bold, links, code) reaches every bridge runtime. Omitted for
   * plain prose: stringifying it only adds Markdown escapes (`snake\_case`) the brain would read.
   * Fail-soft: an unserializable node must not drop the delivery — the brain still gets `text`.
   */
  private async toBridgeMarkdown(message: Message): Promise<string | undefined> {
    if (!message.formatted || isPlainProse(message.formatted)) {
      return undefined;
    }

    try {
      const { stringifyMarkdown }: typeof import('chat') = await esmImport('chat');
      const markdown = stringifyMarkdown(message.formatted).trimEnd();

      return markdown.length > 0 ? markdown : undefined;
    } catch (err) {
      this.logger.warn(err, `Failed to render inbound message ${message.id} as markdown; sending plain text only`);

      return undefined;
    }
  }

  private async mapMessage(
    message: Message,
    storedAttachments?: StoredAttachment[],
    signingContext?: AttachmentSigningContext
  ): Promise<AgentMessage> {
    const markdown = await this.toBridgeMarkdown(message);
    const mapped: AgentMessage = {
      text: message.text,
      ...(markdown !== undefined ? { markdown } : {}),
      platformMessageId: message.id,
      author: {
        userId: message.author.userId,
        fullName: message.author.fullName,
        userName: message.author.userName,
        isBot: message.author.isBot,
        ...(message.author.email ? { email: message.author.email } : {}),
        ...(message.author.isSystem ? { isSystem: true } : {}),
      },
      timestamp: message.metadata?.dateSent?.toISOString() ?? new Date().toISOString(),
    };

    if (signingContext?.platform === AgentPlatformEnum.WEB_CHAT) {
      const metadata = (message.raw as WebChatRawMessage | undefined)?.metadata;
      if (metadata && Object.keys(metadata).length > 0) {
        mapped.metadata = metadata;
      }
    }

    if (signingContext?.platform) {
      const replyTo = resolveInboundReplyTo(signingContext.platform, message, signingContext.platformThreadId);
      if (replyTo) {
        mapped.replyTo = replyTo;
      }
    }

    if (storedAttachments !== undefined) {
      mapped.attachments = signingContext
        ? await this.mapStoredAttachmentsForBridge(storedAttachments, signingContext)
        : [];

      return mapped;
    }

    if (message.attachments?.length) {
      mapped.attachments = message.attachments.map((a) => ({
        type: a.type,
        url: a.url,
        name: a.name,
        mimeType: a.mimeType,
        size: a.size,
      }));
    }

    return mapped;
  }

  private mapConversation(conversation: ConversationEntity): AgentConversation {
    return {
      identifier: conversation.identifier,
      status: conversation.status,
      title: conversation.title,
      metadata: conversation.metadata ?? {},
      messageCount: conversation.messageCount ?? 0,
      createdAt: conversation.createdAt,
      lastActivityAt: conversation.lastActivityAt,
    };
  }

  private mapSubscriber(subscriber: SubscriberEntity | null): AgentSubscriber | null {
    if (!subscriber) {
      return null;
    }

    return {
      subscriberId: subscriber.subscriberId,
      firstName: subscriber.firstName || undefined,
      lastName: subscriber.lastName || undefined,
      email: subscriber.email || undefined,
      phone: subscriber.phone || undefined,
      avatar: subscriber.avatar || undefined,
      locale: subscriber.locale || undefined,
      data: subscriber.data || undefined,
    };
  }

  private async mapReaction(
    reaction: BridgeReaction,
    config: ResolvedAgentConfig,
    conversation: ConversationEntity,
    platformThreadId?: string
  ): Promise<AgentReaction> {
    return {
      messageId: reaction.messageId,
      emoji: { name: reaction.emoji },
      added: reaction.added,
      message: reaction.sourceMessage
        ? await this.mapMessage(reaction.sourceMessage, reaction.sourceMessageStoredAttachments, {
            organizationId: config.organizationId,
            environmentId: config.environmentId,
            conversationId: conversation._id,
            platform: config.platform,
            platformThreadId,
          })
        : null,
    };
  }

  private async mapHistory(activities: ConversationActivityEntity[]): Promise<AgentHistoryEntry[]> {
    const reversed = [...activities].reverse();
    const mapped: AgentHistoryEntry[] = [];

    for (const activity of reversed) {
      mapped.push({
        role: activity.senderType,
        type: activity.type,
        content: activity.content,
        richContent: await this.mapRichContentForBridge(activity.richContent, activity),
        senderName: activity.senderName || undefined,
        signalData: activity.signalData || undefined,
        toolData: activity.toolData || undefined,
        createdAt: activity.createdAt,
      });
    }

    return mapped;
  }

  private async mapRichContentForBridge(
    richContent: Record<string, unknown> | undefined,
    activity: ConversationActivityEntity
  ): Promise<Record<string, unknown> | undefined> {
    if (!richContent) {
      return undefined;
    }

    const rawAttachments = richContent.attachments;

    if (!Array.isArray(rawAttachments)) {
      return richContent;
    }

    const mapped = await mapWithConcurrency(rawAttachments, ATTACHMENT_SIGNING_CONCURRENCY, async (item) => {
      if (!item || typeof item !== 'object') {
        this.logger.warn({ activityId: activity._id?.toString() }, 'History attachment is malformed; omitting');

        return null;
      }

      const att = item as Record<string, unknown>;
      const storageKey = att.storageKey;

      if (typeof storageKey === 'string' && storageKey.length > 0) {
        const url = await this.signAttachmentForHistory(storageKey, activity);

        if (!url) {
          return null;
        }

        return {
          type: att.type,
          url,
          name: att.name,
          mimeType: att.mimeType,
          size: att.size,
        };
      }

      this.logger.warn({ activityId: activity._id?.toString() }, 'History attachment missing storageKey; omitting');

      return null;
    });

    const attachments = mapped.flatMap((entry) => (entry ? [entry] : []));

    return {
      ...richContent,
      attachments,
    };
  }

  private async signAttachmentForHistory(
    storageKey: string,
    activity: ConversationActivityEntity
  ): Promise<string | null> {
    const activityId = activity._id?.toString();
    const expectedPrefix = this.getAttachmentStoragePrefix({
      organizationId: activity._organizationId,
      environmentId: activity._environmentId,
      conversationId: activity._conversationId,
    });

    if (!storageKey.startsWith(expectedPrefix)) {
      this.logger.warn(
        { storageKey, activityId, expectedPrefix },
        'History attachment storageKey outside expected namespace; omitting from bridge payload'
      );

      return null;
    }

    try {
      const url = await this.attachmentStorage.signRead(storageKey);

      if (!url) {
        this.logger.warn({ storageKey, activityId }, 'Agent attachment missing from storage; omitting from history');
      }

      return url;
    } catch (err) {
      this.logger.warn(err, 'Failed to sign agent attachment for history; omitting from bridge payload');
      captureAgentWarning(err, { component: 'bridge-executor', operation: 'sign-history-attachment' });

      return null;
    }
  }

  private async mapStoredAttachmentsForBridge(
    storedAttachments: StoredAttachment[],
    signingContext: AttachmentSigningContext
  ) {
    const mapped = await mapWithConcurrency(storedAttachments, ATTACHMENT_SIGNING_CONCURRENCY, async (attachment) => {
      const url = await this.signStoredAttachmentForBridge(attachment.storageKey, signingContext);

      if (!url) {
        return null;
      }

      return {
        type: attachment.type,
        url,
        name: attachment.name,
        mimeType: attachment.mimeType,
        size: attachment.size,
      };
    });

    return mapped.flatMap((entry) => (entry ? [entry] : []));
  }

  private async signStoredAttachmentForBridge(
    storageKey: string,
    signingContext: AttachmentSigningContext
  ): Promise<string | null> {
    const expectedPrefix = this.getAttachmentStoragePrefix(signingContext);

    if (!storageKey.startsWith(expectedPrefix)) {
      this.logger.warn(
        { storageKey, expectedPrefix },
        'Stored attachment storageKey outside expected namespace; omitting from bridge payload'
      );

      return null;
    }

    try {
      const url = await this.attachmentStorage.signRead(storageKey);

      if (!url) {
        this.logger.warn({ storageKey }, 'Stored attachment missing from storage; omitting from bridge payload');
      }

      return url;
    } catch (err) {
      this.logger.warn(err, 'Failed to sign stored attachment; omitting from bridge payload');
      captureAgentWarning(err, { component: 'bridge-executor', operation: 'sign-stored-attachment' });

      return null;
    }
  }

  private getAttachmentStoragePrefix(context: AttachmentSigningContext): string {
    return `${context.organizationId}/${context.environmentId}/${AGENTS_STORAGE_FOLDER}/${context.conversationId}/`;
  }
}

function mapWorkflowOriginToNotification(origin: WorkflowOriginData): AgentNotification {
  return {
    id: origin.notificationId,
    workflowId: origin.workflowIdentifier,
    messageId: origin.messageId,
    platformMessageId: origin.platformMessageId,
    sentAt: origin.sentAt,
    body: origin.body,
    payload: origin.payload,
  };
}

/** True when the AST is only paragraphs of plain text, i.e. `text` already says everything. */
function isPlainProse(formatted: Root): boolean {
  return formatted.children.every(
    (node) => node.type === 'paragraph' && node.children.every((child) => child.type === 'text')
  );
}
