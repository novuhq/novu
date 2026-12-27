import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { CacheService, PinoLogger } from '@novu/application-generic';
import type { Message } from 'chat';
import { AgentConfigResolver } from '../../../channels/agent-config-resolver.service';
import { AgentEventEnum } from '../../../shared/enums/agent-event.enum';
import { AgentPlatformEnum } from '../../../shared/enums/agent-platform.enum';
import { captureAgentException } from '../../../shared/errors/capture-agent-sentry';
import { asRecord } from '../../../shared/util/raw-record';
import { ChatInstanceRegistry } from '../../ingress/chat-instance.registry';
import { AgentInboundHandler } from '../../ingress/inbound-turn.handler';
import { PlatformApiProxyService, type PlatformApiScope } from '../platform-api/platform-api-proxy.service';
import type { SubscribeToThreadRequestDto, SubscribeToThreadResponseDto } from './thread-subscription.dto';

/** A bridge retries within seconds. A day also covers a customer replaying the event by hand. */
const CLAIM_TTL_SECONDS = 24 * 60 * 60;

interface SlackMessageReader {
  fetchMessage(threadId: string, messageId: string): Promise<Message | null>;
  fetchMessages(threadId: string, options: { limit: number; cursor: string }): Promise<{ messages: Message[] }>;
}

/** The smallest Slack timestamp after `ts`, e.g. `1700000000.000200` → `1700000000.000201`. */
function nextSlackTimestamp(ts: string): string {
  const [seconds, fraction = ''] = ts.split('.');
  const next = (BigInt(`${seconds}${fraction}`) + 1n).toString();

  return fraction ? `${next.slice(0, -fraction.length)}.${next.slice(-fraction.length)}` : next;
}

/**
 * Makes the agent follow a thread from a message it was only told about through `onPlatformEvent`. The caller names
 * the message; Novu reads it from Slack itself, so the conversation never holds text the platform did not deliver.
 */
@Injectable()
export class ThreadSubscriptionsService {
  constructor(
    private readonly logger: PinoLogger,
    private readonly cacheService: CacheService,
    private readonly platformApiProxy: PlatformApiProxyService,
    private readonly agentConfigResolver: AgentConfigResolver,
    private readonly chatInstances: ChatInstanceRegistry,
    private readonly inboundHandler: AgentInboundHandler
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async subscribe(
    scope: PlatformApiScope,
    request: SubscribeToThreadRequestDto
  ): Promise<SubscribeToThreadResponseDto> {
    const { platform, agentId } = await this.platformApiProxy.resolveScope(scope);
    if (platform !== AgentPlatformEnum.SLACK) {
      throw new UnprocessableEntityException(`Subscribing to a thread is not supported on ${platform} yet.`);
    }

    if (request.channelId.startsWith('D')) {
      throw new UnprocessableEntityException('Direct messages already go to `onMessage`.');
    }

    const config = await this.agentConfigResolver.resolve(agentId, scope.integrationIdentifier);
    const installation = await this.agentConfigResolver.resolveSlackInstallation(
      scope.environmentId,
      scope.organizationId,
      scope.integrationIdentifier,
      request.workspaceId
    );
    if (!installation) {
      throw new UnprocessableEntityException('No installation with a bot token was found for this workspace.');
    }

    const claimKey = [
      'agent:thread-subscription',
      scope.environmentId,
      agentId,
      scope.integrationIdentifier,
      request.channelId,
      request.messageId,
    ].join(':');
    if (!(await this.claim(claimKey, agentId))) {
      return { subscribed: true };
    }

    try {
      const chat = await this.chatInstances.getOrCreate(
        `${agentId}:${scope.integrationIdentifier}`,
        agentId,
        platform,
        config
      );
      const adapter = chat.getAdapter(AgentPlatformEnum.SLACK);
      const platformThreadId = `slack:${request.channelId}:${request.threadId ?? request.messageId}`;
      const asInstallation = <T>(fn: () => Promise<T>): Promise<T> =>
        adapter.withBotToken(installation.token, fn, { botUserId: installation.botUserId });

      const message = await asInstallation(() => this.readMessage(adapter, platformThreadId, request, agentId));
      const thread = chat.thread(platformThreadId);
      await thread.subscribe();

      // The agent's turn can take minutes, and the caller is the bridge that will run it.
      void asInstallation(() =>
        this.inboundHandler.handle(agentId, config, thread, message, AgentEventEnum.ON_MESSAGE, undefined, {
          joinThread: true,
        })
      ).catch(async (err) => {
        await this.release(claimKey, agentId);
        this.logger.error({ err, agentId, platform }, 'Failed to start a conversation from a thread subscription');
        captureAgentException(err, {
          component: 'thread-subscriptions',
          operation: 'join-thread',
          agentId,
          integrationIdentifier: scope.integrationIdentifier,
        });
      });
    } catch (err) {
      await this.release(claimKey, agentId);
      throw err;
    }

    return { subscribed: true };
  }

  private async readMessage(
    adapter: SlackMessageReader,
    platformThreadId: string,
    request: SubscribeToThreadRequestDto,
    agentId: string
  ): Promise<Message> {
    let message: Message | null | undefined;
    try {
      message =
        (await adapter.fetchMessage(platformThreadId, request.messageId)) ??
        // Slack can answer a one-message read of a thread with only the thread's first message. The cursor is exclusive,
        // so this page ends with the message, however many replies came after it.
        (
          await adapter.fetchMessages(platformThreadId, { limit: 1, cursor: nextSlackTimestamp(request.messageId) })
        ).messages.find(({ id }) => id === request.messageId);
    } catch (err) {
      this.logger.warn({ err, agentId }, 'Slack refused to return the message to subscribe to');
      throw new UnprocessableEntityException(
        'Slack did not return this message. Check that the app is in the channel and can read its history.'
      );
    }

    if (!message) {
      throw new NotFoundException('The message was not found in this channel.');
    }

    if (message.author.isMe || message.author.isBot === true) {
      throw new UnprocessableEntityException('A conversation can only start from a message written by a person.');
    }

    // Slack leaves the channel and workspace out of messages it returns, and inbound handling reads both.
    message.raw = {
      ...asRecord(message.raw),
      channel: request.channelId,
      ...(request.workspaceId ? { team_id: request.workspaceId } : {}),
    };

    return message;
  }

  /** `false` when this message was already subscribed to. A cache outage lets it through. */
  private async claim(key: string, agentId: string): Promise<boolean> {
    if (!this.cacheService.cacheEnabled()) {
      return true;
    }

    try {
      return (await this.cacheService.setIfNotExist(key, '1', { ttl: CLAIM_TTL_SECONDS })) !== null;
    } catch (err) {
      this.logger.warn({ err, agentId }, 'Thread subscription dedupe unavailable; going on without it');

      return true;
    }
  }

  private async release(key: string, agentId: string): Promise<void> {
    try {
      await this.cacheService.del(key);
    } catch (err) {
      this.logger.warn({ err, agentId }, 'Failed to release a thread subscription claim');
    }
  }
}
