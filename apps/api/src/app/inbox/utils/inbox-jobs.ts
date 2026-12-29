import type { IWebSocketBulkJobDto, IWebSocketDataDto } from '@novu/application-generic';
import type { MessageRef } from '@novu/dal';
import { ChannelTypeEnum, WebSocketEventEnum } from '@novu/shared';
import { chunk, groupBy } from 'es-toolkit';
import type { InboxNotificationDto } from '../dtos/inbox-notification.dto';

const STATUS_FIELDS = [
  'isSeen',
  'isRead',
  'isArchived',
  'isSnoozed',
  'readAt',
  'archivedAt',
  'snoozedUntil',
] as const satisfies ReadonlyArray<keyof InboxNotificationDto>;

/** The status fields that changed, with their new values. A value that was cleared is `null`. */
export type InboxNotificationChanges = { [field in (typeof STATUS_FIELDS)[number]]?: string | boolean | null };

type InboxUpdate = {
  changes: InboxNotificationChanges;
  /** What an Inbox needs to show a notification that enters one of its lists, such as an unsnoozed one. */
  notification?: InboxNotificationDto;
};

type InboxJobsArgs =
  | [event: WebSocketEventEnum.ARCHIVED | WebSocketEventEnum.DELETED, messages: MessageRef[]]
  | [event: WebSocketEventEnum.UPDATED, messages: MessageRef[], update: InboxUpdate];

/** Keeps one socket message small when a subscriber reads, archives or deletes everything. */
const MAX_IDS_PER_EVENT = 500;

/**
 * Builds the socket jobs that tell open Inboxes which notifications changed and refresh their unread count.
 * An Inbox receives only the events of its own context. So each message is announced in the context it belongs to,
 * which an API request can leave out.
 */
export function buildInboxJobs(...[event, messages, update]: InboxJobsArgs): IWebSocketBulkJobDto[] {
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
        toJob({ event, payload: { notificationIds: batch.map((message) => message._id), ...update } })
      ),
      toJob({ event: WebSocketEventEnum.UNREAD }),
    ];
  });
}

export function getStatusChanges(before: InboxNotificationDto, after: InboxNotificationDto): InboxNotificationChanges {
  const changes: InboxNotificationChanges = {};
  for (const field of STATUS_FIELDS) {
    const value = after[field] ?? null;
    if (value !== (before[field] ?? null)) {
      changes[field] = value;
    }
  }

  return changes;
}

/** The jobs for messages that were marked as read or unread together, without a snapshot of each. */
export function buildReadStatusJobs(messages: MessageRef[], isRead: boolean): IWebSocketBulkJobDto[] {
  const readAt = isRead ? new Date().toISOString() : null;

  return buildInboxJobs(WebSocketEventEnum.UPDATED, messages, { changes: { isSeen: true, isRead, readAt } });
}
