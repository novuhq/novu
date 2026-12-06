import { Injectable, UnauthorizedException } from '@nestjs/common';
import { CacheService, PinoLogger } from '@novu/application-generic';
import { ChannelConnectionRepository } from '@novu/dal';
import { isAgentPlatformEventForwarded } from '@novu/shared';
import { Request as ExpressRequest } from 'express';
import { ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { esmImport } from '../../shared/util/esm-import';
import { toWebRequest } from '../../shared/util/express-to-web-request';
import { AgentSubscriberResolver } from '../conversation/agent-subscriber-resolver.service';
import { BridgeExecutorService } from '../runtime/bridge-executor.service';
import { PlatformEventsAccess, platformEventsIneligibleReason } from './platform-events-access.service';
import { type ExtractedPlatformEvent, extractSlackPlatformEvent, parseSlackBody } from './slack-platform-events';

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
  constructor(
    private readonly logger: PinoLogger,
    private readonly cacheService: CacheService,
    private readonly platformEventsAccess: PlatformEventsAccess,
    private readonly bridgeExecutor: BridgeExecutorService,
    private readonly subscriberResolver: AgentSubscriberResolver,
    private readonly channelConnectionRepository: ChannelConnectionRepository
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
        { agentId: config.agentId, eventType: verified.type },
        'Platform event already delivered; dropping the retry'
      );

      return true;
    }

    void this.deliver(config, verified, new Date().toISOString());

    return true;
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
      { agentId: config.agentId, platform: config.platform, eventType: event.type, resolved: subscriberId !== null },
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
      /*
       * One app can be installed in several workspaces, and a Slack Connect user keeps their home workspace's id. Only
       * a link made in the event's own workspace (or one not tied to any workspace) identifies the user here.
       */
      const connection = workspaceId
        ? await this.channelConnectionRepository.findOne(
            {
              _environmentId: config.environmentId,
              _organizationId: config.organizationId,
              integrationIdentifier: config.integrationIdentifier,
              'workspace.id': workspaceId,
            },
            ['identifier']
          )
        : null;

      const resolution = await this.subscriberResolver.resolveSubscriber({
        environmentId: config.environmentId,
        organizationId: config.organizationId,
        platform: config.platform,
        platformUserId,
        integrationIdentifier: config.integrationIdentifier,
        connectionScope: connection?.identifier ?? null,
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
