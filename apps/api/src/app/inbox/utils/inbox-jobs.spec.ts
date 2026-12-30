import type { MessageRef } from '@novu/dal';
import { ChannelTypeEnum, MessagesStatusEnum, WebSocketEventEnum } from '@novu/shared';
import { expect } from 'chai';
import type { InboxNotificationDto } from '../dtos/inbox-notification.dto';
import { buildInboxJobs, buildStatusJobs, getStatusChanges } from './inbox-jobs';

const _environmentId = 'environment-1';
const _organizationId = 'organization-1';

const message = (_id: string, overrides: Partial<MessageRef> = {}): MessageRef => ({
  _id,
  _environmentId,
  _organizationId,
  _subscriberId: 'subscriber-1',
  channel: ChannelTypeEnum.IN_APP,
  seen: false,
  ...overrides,
});

const job = (data: Record<string, unknown>) => ({
  name: 'sendMessage',
  data: { userId: 'subscriber-1', _environmentId, _organizationId, contextKeys: [], ...data },
  groupId: _organizationId,
});

describe('buildInboxJobs', () => {
  it('should send the removed ids and an unread count refresh to the Inbox', () => {
    expect(buildInboxJobs(WebSocketEventEnum.ARCHIVED, [message('1'), message('2')])).to.deep.equal([
      job({ event: WebSocketEventEnum.ARCHIVED, payload: { notificationIds: ['1', '2'] } }),
      job({ event: WebSocketEventEnum.UNREAD }),
    ]);
  });

  it('should send each Inbox only its own notifications', () => {
    const jobs = buildInboxJobs(WebSocketEventEnum.DELETED, [
      message('1'),
      message('2', { _subscriberId: 'subscriber-2' }),
      message('3', { contextKeys: ['tenant:a', 'app:b'] }),
      message('4', { contextKeys: ['app:b', 'tenant:a'] }),
    ]);

    expect(jobs).to.deep.equal([
      job({ event: WebSocketEventEnum.DELETED, payload: { notificationIds: ['1'] } }),
      job({ event: WebSocketEventEnum.UNREAD }),
      job({
        event: WebSocketEventEnum.DELETED,
        userId: 'subscriber-2',
        payload: { notificationIds: ['2'] },
      }),
      job({ event: WebSocketEventEnum.UNREAD, userId: 'subscriber-2' }),
      job({
        event: WebSocketEventEnum.DELETED,
        contextKeys: ['tenant:a', 'app:b'],
        payload: { notificationIds: ['3', '4'] },
      }),
      job({ event: WebSocketEventEnum.UNREAD, contextKeys: ['tenant:a', 'app:b'] }),
    ]);
  });

  it('should send nothing when no Inbox notification was removed', () => {
    expect(buildInboxJobs(WebSocketEventEnum.DELETED, [])).to.deep.equal([]);
    expect(
      buildInboxJobs(WebSocketEventEnum.DELETED, [message('1', { channel: ChannelTypeEnum.EMAIL })])
    ).to.deep.equal([]);
  });

  it('should split a long list of ids and refresh the unread count once', () => {
    const messages = Array.from({ length: 501 }, (_, index) => message(String(index)));

    const jobs = buildInboxJobs(WebSocketEventEnum.ARCHIVED, messages);

    expect(jobs.map(({ data }) => data?.event)).to.deep.equal([
      WebSocketEventEnum.ARCHIVED,
      WebSocketEventEnum.ARCHIVED,
      WebSocketEventEnum.UNREAD,
    ]);
    expect(jobs.flatMap(({ data }) => data?.payload?.notificationIds ?? [])).to.deep.equal(
      messages.map(({ _id }) => _id)
    );
  });
});

describe('buildStatusJobs', () => {
  for (const { status, isSeen } of [
    { status: MessagesStatusEnum.SEEN, isSeen: true },
    { status: MessagesStatusEnum.UNSEEN, isSeen: false },
  ]) {
    it(`should send only the seen status and refresh the unseen count: ${status}`, () => {
      expect(buildStatusJobs([message('1'), message('2')], status)).to.deep.equal([
        job({
          event: WebSocketEventEnum.UPDATED,
          payload: { notificationIds: ['1', '2'], changes: { isSeen } },
        }),
        job({ event: WebSocketEventEnum.UNSEEN }),
      ]);
    });
  }
});

describe('getStatusChanges', () => {
  const notification = { isSeen: true, isRead: true, isArchived: false, isSnoozed: false, readAt: 'then' };
  const changesTo = (after: Partial<InboxNotificationDto>, before: Partial<InboxNotificationDto> = {}) =>
    getStatusChanges(
      { ...notification, ...before } as InboxNotificationDto,
      { ...notification, ...after } as InboxNotificationDto
    );

  it('should have only what changed', () => {
    expect(changesTo({})).to.deep.equal({});
    expect(changesTo({ body: 'other', isArchived: true, archivedAt: 'now' })).to.deep.equal({
      isArchived: true,
      archivedAt: 'now',
    });
  });

  it('should have null for what was cleared, so that it is not lost on the way to the Inbox', () => {
    expect(changesTo({ readAt: undefined, isRead: false })).to.deep.equal({ isRead: false, readAt: null });
    expect(changesTo({}, { isSnoozed: true, snoozedUntil: 'later' })).to.deep.equal({
      isSnoozed: false,
      snoozedUntil: null,
    });
  });
});
