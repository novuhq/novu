import type { IWebSocketBulkJobDto, IWebSocketDataDto } from '@novu/application-generic';
import type { MessageRef } from '@novu/dal';
import { ChannelTypeEnum, WebSocketEventEnum } from '@novu/shared';
import { chunk, groupBy } from 'es-toolkit';

type InboxRemovalEvent = WebSocketEventEnum.ARCHIVED | WebSocketEventEnum.DELETED;

/** Keeps one socket message small when a subscriber archives or deletes everything. */
const MAX_IDS_PER_EVENT = 500;

/**
 * Builds the socket jobs that make open Inboxes drop archived or deleted notifications and refresh their unread count.
 * An Inbox receives only the events of its own context. So each message is announced in the context it belongs to,
 * which an API request can leave out.
 */
export function buildInboxRemovalJobs(event: InboxRemovalEvent, messages: MessageRef[]): IWebSocketBulkJobDto[] {
  const inAppMessages = messages.filter((message) => message.channel === ChannelTypeEnum.IN_APP);
  const messagesByInbox = groupBy(inAppMessages, (message) =>
    JSON.stringify([message._subscriberId, [...(message.contextKeys ?? [])].sort()])
  );

  return Object.values(messagesByInbox).flatMap((inboxMessages) => {
    const [{ _subscriberId, _environmentId, _organizationId, contextKeys }] = inboxMessages;
    const toJob = (data: Pick<IWebSocketDataDto, 'event' | 'payload'>): IWebSocketBulkJobDto => ({
      name: 'sendMessage',
      data: {
        ...data,
        userId: _subscriberId,
        _environmentId,
        _organizationId,
        contextKeys: contextKeys ?? [],
      },
      groupId: _organizationId,
    });

    return [
      ...chunk(inboxMessages, MAX_IDS_PER_EVENT).map((batch) =>
        toJob({ event, payload: { notificationIds: batch.map((message) => message._id) } })
      ),
      toJob({ event: WebSocketEventEnum.UNREAD }),
    ];
  });
}
