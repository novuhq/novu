import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AnalyticsService,
  buildFeedKey,
  buildSubscriberKey,
  CachedQuery,
  CachedResponse,
  InstrumentUsecase,
  isMissingEntity,
} from '@novu/application-generic';
import { MessageRepository, SubscriberEntity, SubscriberRepository } from '@novu/dal';
import { ActorTypeEnum, ChannelTypeEnum, sanitizeMessageCta } from '@novu/shared';
import { FeedResponseDto } from '../../dtos/feeds-response.dto';
import { GetNotificationsFeedCommand } from './get-notifications-feed.command';

/** Matches MAX_PAYLOAD_QUERY_DEPTH in MessageRepository: `payload.a.b.c` is the deepest filterable path. */
const MAX_PAYLOAD_FILTER_DEPTH = 3;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The payload filter is flattened into dot-path equality matches. Reject operator keys and
 * objects nested past the max depth, which Mongo would otherwise read as query operators.
 */
function assertPayloadFilter(value: Record<string, unknown>, depth: number): void {
  for (const [key, nested] of Object.entries(value)) {
    if (key.startsWith('$')) {
      throw new BadRequestException(`Invalid payload filter, key "${key}" is not allowed.`);
    }

    if (!isPlainObject(nested)) {
      continue;
    }

    if (depth >= MAX_PAYLOAD_FILTER_DEPTH) {
      throw new BadRequestException(
        `Invalid payload filter, objects can be nested at most ${MAX_PAYLOAD_FILTER_DEPTH} levels deep.`
      );
    }

    assertPayloadFilter(nested, depth + 1);
  }
}

@Injectable()
export class GetNotificationsFeed {
  constructor(
    private messageRepository: MessageRepository,
    private analyticsService: AnalyticsService,
    private subscriberRepository: SubscriberRepository
  ) {}

  private getPayloadObject(payload?: string): object | undefined {
    if (!payload) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(payload, 'base64').toString());
    } catch (e) {
      throw new BadRequestException('Invalid payload, the JSON object should be encoded to base64 string.');
    }

    if (!isPlainObject(parsed)) {
      throw new BadRequestException('Invalid payload, it should be a base64 encoded JSON object.');
    }

    assertPayloadFilter(parsed, 1);

    return parsed;
  }

  @InstrumentUsecase()
  async execute(command: GetNotificationsFeedCommand): Promise<FeedResponseDto> {
    const payload = this.getPayloadObject(command.payload);

    const subscriber = await this.fetchSubscriber({
      _environmentId: command.environmentId,
      subscriberId: command.subscriberId,
    });

    if (!subscriber) {
      throw new BadRequestException(
        `Subscriber not found for this environment with the id: ${
          command.subscriberId
        }. Make sure to create a subscriber before fetching the feed.`
      );
    }

    const feed = await this.messageRepository.findBySubscriberChannel(
      command.environmentId,
      subscriber._id,
      ChannelTypeEnum.IN_APP,
      { feedId: command.feedId, seen: command.query.seen, read: command.query.read, payload },
      {
        limit: command.limit,
        skip: command.page * command.limit,
      },
      command.contextKeys
    );

    if (feed.length) {
      this.analyticsService.mixpanelTrack('Fetch Feed - [Notification Center]', '', {
        _subscriber: feed[0]?._subscriberId,
        _organization: command.organizationId,
        feedSize: feed.length,
      });
    }

    for (const message of feed) {
      if (message._actorId && message.actor?.type === ActorTypeEnum.USER) {
        message.actor.data = message.actorSubscriber?.avatar || null;
      }
    }

    const skip = command.page * command.limit;
    let totalCount = 0;

    if (feed.length) {
      totalCount = await this.messageRepository.getCount(
        command.environmentId,
        subscriber._id,
        ChannelTypeEnum.IN_APP,
        {
          feedId: command.feedId,
          seen: command.query.seen,
          read: command.query.read,
          payload,
        },
        { limit: command.limit + 1, skip },
        command.contextKeys
      );
    }

    const hasMore = feed.length < totalCount;
    totalCount = Math.min(totalCount, command.limit);

    const data = feed.map((el) => ({
      ...el,
      content: el.content as string,
      cta: sanitizeMessageCta(el.cta),
    }));

    return {
      data,
      totalCount,
      hasMore,
      pageSize: command.limit,
      page: command.page,
    };
  }

  @CachedResponse({
    builder: (command: { subscriberId: string; _environmentId: string }) =>
      buildSubscriberKey({
        _environmentId: command._environmentId,
        subscriberId: command.subscriberId,
      }),
    options: { skipSaveToCache: isMissingEntity },
  })
  private async fetchSubscriber({
    subscriberId,
    _environmentId,
  }: {
    subscriberId: string;
    _environmentId: string;
  }): Promise<SubscriberEntity | null> {
    return await this.subscriberRepository.findBySubscriberId(_environmentId, subscriberId);
  }
}
