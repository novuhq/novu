import type { MessageRef } from '@novu/dal';
import { ChannelTypeEnum, WebSocketEventEnum } from '@novu/shared';
import { expect } from 'chai';
import { buildInboxRemovalJobs } from './inbox-removal-jobs';

const _environmentId = 'environment-1';
const _organizationId = 'organization-1';

const message = (_id: string, overrides: Partial<MessageRef> = {}): MessageRef => ({
  _id,
  _environmentId,
  _organizationId,
  _subscriberId: 'subscriber-1',
  channel: ChannelTypeEnum.IN_APP,
  ...overrides,
});

const job = (data: Record<string, unknown>) => ({
  name: 'sendMessage',
  data: { userId: 'subscriber-1', _environmentId, _organizationId, contextKeys: [], ...data },
  groupId: _organizationId,
});

describe('buildInboxRemovalJobs', () => {
  it('should send the removed ids and an unread count refresh to the Inbox', () => {
    expect(buildInboxRemovalJobs(WebSocketEventEnum.ARCHIVED, [message('1'), message('2')])).to.deep.equal([
      job({ event: WebSocketEventEnum.ARCHIVED, payload: { notificationIds: ['1', '2'] } }),
      job({ event: WebSocketEventEnum.UNREAD }),
    ]);
  });

  it('should send each Inbox only its own notifications', () => {
    const jobs = buildInboxRemovalJobs(WebSocketEventEnum.DELETED, [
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
    expect(buildInboxRemovalJobs(WebSocketEventEnum.DELETED, [])).to.deep.equal([]);
    expect(
      buildInboxRemovalJobs(WebSocketEventEnum.DELETED, [message('1', { channel: ChannelTypeEnum.EMAIL })])
    ).to.deep.equal([]);
  });

  it('should split a long list of ids and refresh the unread count once', () => {
    const messages = Array.from({ length: 501 }, (_, index) => message(String(index)));

    const jobs = buildInboxRemovalJobs(WebSocketEventEnum.ARCHIVED, messages);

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
