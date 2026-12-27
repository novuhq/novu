import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { CacheService, PinoLogger } from '@novu/application-generic';
import {
  AGENT_PLATFORM_MESSAGE_EVENTS,
  isAgentPlatformEventForwarded,
  isAgentPlatformMessageForwarded,
} from '@novu/shared';
import type { Message } from 'chat';
import { Request as ExpressRequest } from 'express';
import { AgentConfigResolver, ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { esmImport } from '../../shared/util/esm-import';
import { toWebRequest } from '../../shared/util/express-to-web-request';
import { extractWorkspaceId } from '../../shared/util/workspace-id';
import { AgentSubscriberResolver } from '../conversation/agent-subscriber-resolver.service';
import { BridgeExecutorService } from '../runtime/bridge-executor.service';
import { PlatformEventsAccess, platformEventsIneligibleReason } from './platform-events-access.service';
import {
  type ExtractedPlatformEvent,
  extractSlackChannelMessage,
  extractSlackPlatformEvent,
  parseSlackBody,
  type SlackWebhookReceiver,
  slackPostingAppId,
  slackWebhookReceiver,
} from './slack-platform-events';

/** The part of `@chat-adapter/slack/webhook` used here (ESM-only, so loaded through `esmImport`). */
interface SlackWebhookModule {
  verifySlackRequest(request: Request, options: { signingSecret?: string }): Promise<string>;
  SlackWebhookVerificationError: new (...args: never[]) => Error;
}

/** Long enough to cover Slack's retries (up to about 5 minutes after the first delivery). */
const DEDUPE_TTL_SECONDS = 10 * 60;

/**
 * Forwards platform events Novu does not handle to the bridge as `onPlatformEvent`, before the Chat SDK sees the
 * request (its adapters drop event types they do not know). Acks the platform first and delivers in the background.
 */
@Injectable()
export class PlatformEventIngress {
  private readonly webhookReceiver = new AsyncLocalStorage<SlackWebhookReceiver | undefined>();

  constructor(
    private readonly logger: PinoLogger,
    private readonly cacheService: CacheService,
    private readonly platformEventsAccess: PlatformEventsAccess,
    private readonly bridgeExecutor: BridgeExecutorService,
    private readonly subscriberResolver: AgentSubscriberResolver,
    private readonly agentConfigResolver: AgentConfigResolver
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * `true` when the request was a forwarded platform event and is fully handled (the caller answers 200).
   * `false` leaves it to the Chat SDK. Reads nothing unless the integration forwards at least one event type.
   */
  async tryHandle(config: ResolvedAgentConfig, req: ExpressRequest): Promise<boolean> {
    if (!config.platformEventsForward?.length || config.platform !== AgentPlatformEnum.SLACK) {
      return false;
    }

    // Cheap check on the parsed body; the signature is verified before anything is trusted.
    const candidate = extractSlackPlatformEvent(req.body);
    if (!candidate || !isAgentPlatformEventForwarded(config.platform, config.platformEventsForward, candidate.type)) {
      return false;
    }

    if (
      platformEventsIneligibleReason(config) ||
      !(await this.platformEventsAccess.isEnabled(config.organizationId, config.environmentId))
    ) {
      return false;
    }

    const verified = extractSlackPlatformEvent(
      parseSlackBody(await this.verifySlack(req, config.credentials.signingSecret))
    );
    if (!verified || !isAgentPlatformEventForwarded(config.platform, config.platformEventsForward, verified.type)) {
      return false;
    }

    if (!(await this.claim(config, verified))) {
      this.logger.debug(
        { agentId: config.agentId, platformEventType: verified.type, platformEventId: verified.id },
        'Platform event already delivered; dropping the retry'
      );

      return true;
    }

    void this.deliver(config, verified, new Date().toISOString());

    return true;
  }

  /**
   * Runs the Chat SDK's webhook handler with the receiving app and workspace at hand for `forwardMessages`. The SDK
   * passes on only the message, whose `team` is the author's: for a Slack Connect guest that is not where the app is
   * installed.
   */
  runAsWebhookReceiver<T>(platform: AgentPlatformEnum, body: unknown, fn: () => T): T {
    return this.webhookReceiver.run(platform === AgentPlatformEnum.SLACK ? slackWebhookReceiver(body) : undefined, fn);
  }

  /** Whether the integration lists a message subscription (`message.channels`). Reads nothing. */
  forwardsMessages(config: ResolvedAgentConfig): boolean {
    const names = Object.values(AGENT_PLATFORM_MESSAGE_EVENTS[config.platform] ?? {});

    return (
      names.some((name) => config.platformEventsForward?.includes(name)) && !platformEventsIneligibleReason(config)
    );
  }

  /**
   * Forwards channel messages that `onMessage` does not get, oldest first. The caller decides that, after the Chat SDK
   * verified, deduplicated and routed them, so one message never reaches both handlers.
   */
  async forwardMessages(config: ResolvedAgentConfig, messages: Message[]): Promise<void> {
    if (
      !this.forwardsMessages(config) ||
      !(await this.platformEventsAccess.isEnabled(config.organizationId, config.environmentId))
    ) {
      return;
    }

    const receiver = this.webhookReceiver.getStore();
    for (const message of messages) {
      const extracted = extractSlackChannelMessage(message.raw);
      if (
        !extracted ||
        !isAgentPlatformMessageForwarded(config.platform, config.platformEventsForward, extracted.channelType)
      ) {
        continue;
      }

      const workspaceId = receiver?.workspaceId ?? extractWorkspaceId(config.platform, message.raw) ?? undefined;
      if (await this.isOwnMessage(config, message, { appId: receiver?.appId, workspaceId })) {
        continue;
      }

      await this.deliver(
        config,
        { ...extracted.event, ...(workspaceId ? { workspaceId } : {}) },
        new Date().toISOString()
      );
    }
  }

  /**
   * The SDK drops the agent's own messages only when it knows the bot's user id. A handler that answers every message
   * would loop on its own replies, so a bot message whose author can't be told apart from the agent counts as its own.
   */
  private async isOwnMessage(
    config: ResolvedAgentConfig,
    message: Message,
    receiver: SlackWebhookReceiver
  ): Promise<boolean> {
    if (message.author.isMe) {
      return true;
    }

    if (message.author.isBot !== true) {
      return false;
    }

    // Slack leaves `user` out of posts made under a custom name, so the posting app tells more than the author does.
    const postingAppId = slackPostingAppId(message.raw);
    if (receiver.appId && postingAppId) {
      return receiver.appId === postingAppId;
    }

    const installation = await this.agentConfigResolver.resolveSlackInstallation(
      config.environmentId,
      config.organizationId,
      config.integrationIdentifier,
      receiver.workspaceId
    );

    return !installation?.botUserId || installation.botUserId === message.author.userId;
  }

  /** After the ack: resolves who caused the event, then hands it to the bridge. */
  private async deliver(config: ResolvedAgentConfig, event: ExtractedPlatformEvent, receivedAt: string): Promise<void> {
    const subscriberId = await this.subscriberIdOf(config, event.platformUserId, event.workspaceId);

    void this.bridgeExecutor.deliverPlatformEvent(config, {
      id: event.id,
      type: event.type,
      payload: event.payload,
      ...(event.workspaceId ? { workspaceId: event.workspaceId } : {}),
      subscriberId,
      integrationIdentifier: config.integrationIdentifier,
      receivedAt,
    });

    this.logger.info(
      {
        agentId: config.agentId,
        integrationIdentifier: config.integrationIdentifier,
        platform: config.platform,
        // Not `eventType`: New Relic reserves that attribute and drops it at ingest.
        platformEventType: event.type,
        platformEventId: event.id,
        resolved: subscriberId !== null,
      },
      'Forwarded platform event to the bridge'
    );
  }

  /** The subscriber linked to the platform user, or `null` when there is no user, no link, or the lookup fails. */
  private async subscriberIdOf(
    config: ResolvedAgentConfig,
    platformUserId: string | undefined,
    workspaceId: string | undefined
  ): Promise<string | null> {
    if (!platformUserId) {
      return null;
    }

    try {
      // One app can be installed in several workspaces, and a Slack Connect user keeps their home workspace's id: only
      // a link made in the event's own workspace (or one not tied to any workspace) identifies the user here.
      const resolution = await this.subscriberResolver.resolveSubscriber({
        environmentId: config.environmentId,
        organizationId: config.organizationId,
        platform: config.platform,
        platformUserId,
        integrationIdentifier: config.integrationIdentifier,
        platformWorkspaceId: workspaceId ?? null,
      });

      return resolution.outcome === 'resolved' ? resolution.subscriberId : null;
    } catch (err) {
      this.logger.warn(
        { err, agentId: config.agentId },
        'Platform event subscriber lookup failed; delivering without one'
      );

      return null;
    }
  }

  /** First delivery wins. A cache outage lets the event through: one duplicate beats a lost event. */
  private async claim(config: ResolvedAgentConfig, event: ExtractedPlatformEvent): Promise<boolean> {
    const key = `agent:platform-event:${config.environmentId}:${config.agentId}:${config.integrationIdentifier}:${event.id}`;

    if (!this.cacheService.cacheEnabled()) {
      return true;
    }

    try {
      // Redis answers `OK` when the key was set and `null` when it already existed.
      return (await this.cacheService.setIfNotExist(key, '1', { ttl: DEDUPE_TTL_SECONDS })) !== null;
    } catch (err) {
      this.logger.warn({ err, agentId: config.agentId }, 'Platform event dedupe unavailable; delivering anyway');

      return true;
    }
  }

  private async verifySlack(req: ExpressRequest, signingSecret?: string): Promise<string> {
    const { verifySlackRequest, SlackWebhookVerificationError }: SlackWebhookModule =
      await esmImport('@chat-adapter/slack/webhook');

    try {
      return await verifySlackRequest(toWebRequest(req), { signingSecret });
    } catch (err) {
      if (err instanceof SlackWebhookVerificationError) {
        throw new UnauthorizedException('Invalid Slack request signature');
      }

      throw err;
    }
  }
}
