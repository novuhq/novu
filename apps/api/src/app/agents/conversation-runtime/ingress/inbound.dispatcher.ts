import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { PinoLogger } from '@novu/application-generic';
import type { WebChatSession, WebChatWebhookOptions } from '@novu/chat-adapter-web-chat';
import type { Chat } from 'chat';
import { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import { AgentConfigResolver, AgentConfigResolveSource } from '../../channels/agent-config-resolver.service';
import type { AgentEmailActionClaims } from '../../email/agent-email-action-token.service';
import { WhatsAppFirstMessageStatus } from '../../human-relay/whatsapp-first-message-status.service';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { sendWebResponse, toWebRequest } from '../../shared/util/express-to-web-request';
import { runWithSlackEventWorkspace } from '../../shared/util/slack-event-workspace';
import { PlatformEventIngress } from '../platform-events/platform-event.ingress';
import { ChatInstanceRegistry, InboundCallbacks, platformAdapterKey } from './chat-instance.registry';
import { isSlackAppHomeMessagesOpenedBody, SlackAppHomeOpenedIngress } from './slack-app-home-opened.ingress';
import { isSlackAppUninstalledBody, SlackAppUninstallIngress } from './slack-app-uninstall.ingress';
import { isSlackUrlVerificationBody, SlackUrlVerificationIngress } from './slack-url-verification.ingress';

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

type WebChatDispatch = { agentId: string; integrationIdentifier: string; verifiedSession: WebChatSession };

function assertWebChatCameThroughController(platform: AgentPlatformEnum, verifiedSession?: WebChatSession): void {
  if (platform === AgentPlatformEnum.WEB_CHAT && !verifiedSession) {
    throw new NotFoundException('Web Chat messages are accepted only at POST /v1/web-chat/conversations');
  }
}

function assertSessionInAgentScope(
  config: Pick<WebChatSession, 'environmentId' | 'organizationId'>,
  verifiedSession?: WebChatSession
): void {
  if (
    verifiedSession &&
    (verifiedSession.environmentId !== config.environmentId || verifiedSession.organizationId !== config.organizationId)
  ) {
    throw new HttpException({ message: 'Unauthorized' }, HttpStatus.UNAUTHORIZED);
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
    return this.dispatch(agentId, integrationIdentifier, req, res, options);
  }

  handleWebChat(
    { agentId, integrationIdentifier, verifiedSession }: WebChatDispatch,
    req: ExpressRequest,
    res: ExpressResponse
  ) {
    return this.dispatch(agentId, integrationIdentifier, req, res, { source: 'webhook_message', verifiedSession });
  }

  private async dispatch(
    agentId: string,
    integrationIdentifier: string,
    req: ExpressRequest,
    res: ExpressResponse,
    options: { source: AgentConfigResolveSource; verifiedSession?: WebChatSession }
  ) {
    // Resolving needs an active agent and a usable bot token, and an uninstalled workspace has neither.
    if (options.source === 'webhook_message' && isSlackAppUninstalledBody(req.body)) {
      if (await this.slackAppUninstall.handle(agentId, integrationIdentifier, req)) {
        res.status(200).json({});

        return;
      }
    }

    // Slack checks a request URL when it is saved, which can be before the agent is active or the workspace installed.
    if (options.source === 'webhook_message' && !options.verifiedSession && isSlackUrlVerificationBody(req.body)) {
      const challenge = await this.slackUrlVerification.handle(agentId, integrationIdentifier, req);
      if (challenge !== null) {
        res.status(200).json({ challenge });

        return;
      }
    }

    const isSlackAppHomeOpen = options.source === 'webhook_message' && isSlackAppHomeMessagesOpenedBody(req.body);
    const config = await this.agentConfigResolver.resolve(agentId, integrationIdentifier, {
      source: options.source,
      // The welcome handler logs and skips a workspace with no installation; Slack still gets its 200.
      allowMissingSlackBotToken: isSlackAppHomeOpen,
    });
    const { platform } = config;

    assertWebChatCameThroughController(platform, options.verifiedSession);
    assertSessionInAgentScope(config, options.verifiedSession);

    // Events the integration forwards to `onPlatformEvent` (e.g. Slack `link_shared`); the Chat SDK drops them.
    if (options.source === 'webhook_message' && (await this.platformEventIngress.tryHandle(config, req))) {
      res.status(200).send('');

      return;
    }

    // The Chat SDK drops Messages-tab opens unless `agentView` is on, so the welcome message is sent here.
    if (isSlackAppHomeOpen && platform === AgentPlatformEnum.SLACK) {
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

    const webhookOptions: WebChatWebhookOptions | undefined = options.verifiedSession
      ? { verifiedSession: options.verifiedSession }
      : undefined;
    const webResponse = await this.platformEventIngress.runAsWebhookReceiver(platform, req.body, () =>
      runWithSlackEventWorkspace(platform, req.body, () => handler(toWebRequest(req), webhookOptions))
    );

    // The adapter answers ok only for an authenticated request (a platform signature, or the session the Web Chat
    // controller verified), so an unsigned request to this public URL can never link an orphaned integration to the agent.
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

    await sendWebResponse(webResponse, res);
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
