import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PinoLogger } from '@novu/application-generic';
import type { Chat } from 'chat';
import { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import {
  AgentConfigResolver,
  AgentConfigResolveSource,
  ResolvedAgentConfig,
} from '../../channels/agent-config-resolver.service';
import type { AgentEmailActionClaims } from '../../email/agent-email-action-token.service';
import { WhatsAppFirstMessageStatus } from '../../human-relay/whatsapp-first-message-status.service';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { sendWebResponse, toWebRequest } from '../../shared/util/express-to-web-request';
import { PlatformEventIngress } from '../platform-events/platform-event.ingress';
import { currentAgentWebhookLog } from '../request-logs/agent-webhook-log';
import { ChatInstanceRegistry, InboundCallbacks, platformAdapterKey } from './chat-instance.registry';
import { isSlackAppHomeMessagesOpenedBody, SlackAppHomeOpenedIngress } from './slack-app-home-opened.ingress';
import { isSlackAppUninstalledBody, SlackAppUninstallIngress } from './slack-app-uninstall.ingress';
import { isSlackUrlVerificationBody, SlackUrlVerificationIngress } from './slack-url-verification.ingress';

/** An adapter that refuses a webhook answers 401/403 for a bad signature or verify token, 400 for a bad payload. */
function recordAdapterRejection(
  log: NonNullable<ReturnType<typeof currentAgentWebhookLog>>,
  method: string,
  status: number
): void {
  if (status === 401 || status === 403) {
    log.misconfigured(
      `The platform adapter rejected the webhook (HTTP ${status}): signature or verify token check failed`
    );
  } else if (status === 400 && method === 'POST') {
    log.misconfigured('The platform adapter could not parse the webhook payload (HTTP 400)');
  }
}

/**
 * Thrown by `InboundDispatcher.processEmailAction` when a failure is provably pre-dispatch —
 * i.e. token validation, agent-config lookup, or chat/adapter setup failed before the chat
 * SDK had a chance to invoke the agent's `onAction` handler. Callers can safely retry these
 * via single-use token release. Any other error (including raw exceptions out of
 * `chat.processAction`) MUST be treated as potentially post-dispatch and not replayed.
 */
export class AgentActionPreDispatchError extends Error {
  readonly preDispatch = true as const;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'AgentActionPreDispatchError';
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

@Injectable()
export class InboundDispatcher {
  constructor(
    private readonly logger: PinoLogger,
    private readonly registry: ChatInstanceRegistry,
    private readonly agentConfigResolver: AgentConfigResolver,
    private readonly whatsAppFirstMessageStatus: WhatsAppFirstMessageStatus,
    private readonly slackAppUninstall: SlackAppUninstallIngress,
    private readonly slackAppHomeOpened: SlackAppHomeOpenedIngress,
    private readonly platformEventIngress: PlatformEventIngress,
    private readonly slackUrlVerification: SlackUrlVerificationIngress
  ) {
    this.logger.setContext(this.constructor.name);
  }

  registerInboundCallbacks(callbacks: InboundCallbacks): void {
    this.registry.registerInboundCallbacks(callbacks);
  }

  handleWebhook(
    agentId: string,
    integrationIdentifier: string,
    req: ExpressRequest,
    res: ExpressResponse,
    options: { source: AgentConfigResolveSource }
  ) {
    return this.dispatch(agentId, integrationIdentifier, req, res, { ...options, webChat: false });
  }

  handleWebChat(agentId: string, integrationIdentifier: string, req: ExpressRequest, res: ExpressResponse) {
    return this.dispatch(agentId, integrationIdentifier, req, res, { source: 'webhook_message', webChat: true });
  }

  private async dispatch(
    agentId: string,
    integrationIdentifier: string,
    req: ExpressRequest,
    res: ExpressResponse,
    options: { source: AgentConfigResolveSource; webChat: boolean }
  ) {
    // Resolving needs an active agent and a usable bot token, and an uninstalled workspace has neither.
    if (options.source === 'webhook_message' && isSlackAppUninstalledBody(req.body)) {
      if (await this.slackAppUninstall.handle(agentId, integrationIdentifier, req)) {
        res.status(200).json({});

        return;
      }
    }

    // Slack checks a request URL when it is saved, which can be before the agent is active or the workspace installed.
    if (options.source === 'webhook_message' && !options.webChat && isSlackUrlVerificationBody(req.body)) {
      const challenge = await this.slackUrlVerification.handle(agentId, integrationIdentifier, req);
      if (challenge !== null) {
        res.status(200).json({ challenge });

        return;
      }
    }

    const config = await this.agentConfigResolver.resolve(agentId, integrationIdentifier, {
      source: options.source,
    });
    const { platform } = config;
    const webhookLog = options.webChat ? undefined : currentAgentWebhookLog();
    webhookLog?.resolved({
      organizationId: config.organizationId,
      environmentId: config.environmentId,
      agentId: config.agentId,
      integrationIdentifier: config.integrationIdentifier,
      platform,
    });

    if (platform === AgentPlatformEnum.WEB_CHAT && !options.webChat) {
      throw new NotFoundException('Web Chat messages are accepted only at POST /v1/web-chat/conversations');
    }

    // Events the integration forwards to `onPlatformEvent` (e.g. Slack `link_shared`); the Chat SDK drops them.
    if (options.source === 'webhook_message' && (await this.platformEventIngress.tryHandle(config, req))) {
      res.status(200).send('');

      return;
    }

    // The Chat SDK drops Messages-tab opens unless `agentView` is on, so the welcome message is sent here.
    if (
      options.source === 'webhook_message' &&
      platform === AgentPlatformEnum.SLACK &&
      isSlackAppHomeMessagesOpenedBody(req.body)
    ) {
      // `handle` throws unless the Slack signature is valid.
      await this.slackAppHomeOpened.handle(config, req);
      await this.agentConfigResolver.persistPendingAgentIntegrationLink(config);
      res.status(200).json({});

      return;
    }

    const instanceKey = `${agentId}:${integrationIdentifier}`;

    const chat = await this.registry.getOrCreate(instanceKey, agentId, platform, config);
    // Webhook handlers are keyed by adapter map key, not platform enum (Photon registers as `imessage`).
    const handler = chat.webhooks[platformAdapterKey(platform)];
    if (!handler) {
      throw new BadRequestException(`Platform ${platform} not configured for agent ${agentId}`);
    }

    const webRequest = toWebRequest(req);
    // The Chat SDK runs message handlers in the background; the webhook's log waits for them before it is written.
    const webResponse = await handler(
      webRequest,
      webhookLog ? { waitUntil: (task: Promise<unknown>) => void webhookLog.track(task) } : undefined
    );

    await this.afterAdapterResponse(config, req, webResponse, webhookLog);

    await sendWebResponse(webResponse, res);
  }

  /** Follow-up on the adapter's answer to an inbound webhook, before it is sent back to the platform. */
  private async afterAdapterResponse(
    config: ResolvedAgentConfig,
    req: ExpressRequest,
    webResponse: Response,
    webhookLog: ReturnType<typeof currentAgentWebhookLog>
  ): Promise<void> {
    const { platform, agentId } = config;

    if (webhookLog) {
      recordAdapterRejection(webhookLog, req.method, webResponse.status);
    }

    // The adapter answers ok only after it verified the platform signature, so an unsigned
    // request to this public URL can never link an orphaned integration to the agent.
    if (webResponse.ok) {
      await this.agentConfigResolver.persistPendingAgentIntegrationLink(config);
    }

    // Only after the adapter verified Meta's signature: the delivery statuses it drops can say a first message failed.
    // Not awaited, so Meta's webhook is answered at once.
    if (webResponse.ok && req.method === 'POST' && platform === AgentPlatformEnum.WHATSAPP) {
      void this.whatsAppFirstMessageStatus
        .record(config, req.body ?? (req as ExpressRequest & { rawBody?: Buffer }).rawBody?.toString('utf8'))
        .catch((err) => this.logger.warn({ err, agentId }, 'Could not read WhatsApp delivery statuses'));
    }
  }

  /**
   * Dispatches a verified email-button click into the chat SDK so it flows through the same
   * `chat.onAction` → `AgentInboundHandler.handleAction` → bridge `onAction` path that
   * inbound platforms (Slack/Teams) already use.
   */
  async processEmailAction(claims: AgentEmailActionClaims): Promise<void> {
    const { agentId, integrationIdentifier } = claims;

    let chat: Chat;
    let emailAdapter: ReturnType<Chat['getAdapter']>;
    try {
      const config = await this.agentConfigResolver.resolve(agentId, integrationIdentifier);

      if (config.platform !== AgentPlatformEnum.EMAIL) {
        throw new BadRequestException(
          `Agent ${agentId} integration ${integrationIdentifier} is not configured for the email platform`
        );
      }

      const instanceKey = `${agentId}:${integrationIdentifier}`;
      chat = await this.registry.getOrCreate(instanceKey, agentId, config.platform, config);

      emailAdapter = chat.getAdapter(AgentPlatformEnum.EMAIL);
      if (!emailAdapter) {
        throw new BadRequestException(`Email adapter not available for agent ${agentId}`);
      }
    } catch (err) {
      throw new AgentActionPreDispatchError('Failed to resolve agent context before dispatching email action', err);
    }

    await chat.processAction(
      {
        adapter: emailAdapter,
        actionId: claims.actionId,
        value: claims.value,
        messageId: claims.messageId,
        threadId: claims.threadId,
        user: {
          userId: claims.userIdentifier,
          userName: claims.userIdentifier,
          fullName: claims.userIdentifier,
          isBot: false,
          isMe: false,
        },
        raw: {},
      },
      undefined
    );
  }
}
