import { IWebSocketBulkJobDto, WebSocketsQueueService } from '@novu/application-generic';
import { MessageEntity, MessageRepository } from '@novu/dal';
import { ChannelTypeEnum, WebSocketEventEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const { ARCHIVED, DELETED, UNREAD, UNSEEN, UPDATED } = WebSocketEventEnum;

describe('Socket events for changed notifications #novu-v2', () => {
  const messageRepository = new MessageRepository();
  let session: UserSession;
  let addBulk: sinon.SinonStub<[IWebSocketBulkJobDto[]], Promise<void>>;
  let unread: MessageEntity;
  let read: MessageEntity;

  const createMessage = (overrides: Partial<MessageEntity> = {}) =>
    messageRepository.create({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      _subscriberId: session.subscriberProfile?._id,
      _templateId: MessageRepository.createObjectId(),
      _notificationId: MessageRepository.createObjectId(),
      channel: ChannelTypeEnum.IN_APP,
      content: 'Test content',
      transactionId: 'transaction-1',
      seen: false,
      read: false,
      archived: false,
      ...overrides,
    });

  const sentJobs = () => addBulk.getCalls().flatMap(({ args: [jobs] }) => jobs);

  const inbox = (method: 'patch' | 'post' | 'delete', path: string) =>
    session.testAgent[method](`/v1/inbox/notifications${path}`).set(
      'Authorization',
      `Bearer ${session.subscriberToken}`
    );

  const subscriberApi = (method: 'patch' | 'post' | 'delete', path: string) =>
    session.testAgent[method](`/v2/subscribers/${session.subscriberId}/notifications${path}`);

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    unread = await createMessage();
    read = await createMessage({ read: true });
    await createMessage({ channel: ChannelTypeEnum.EMAIL });
    addBulk = sinon.stub(WebSocketsQueueService.prototype, 'addBulk').resolves();
  });

  afterEach(() => {
    sinon.restore();
  });

  const endpoints: Array<{
    name: string;
    event: WebSocketEventEnum;
    send: () => PromiseLike<{ status: number }>;
    removed: () => MessageEntity[];
  }> = [
    {
      name: 'archive one through the Inbox API',
      event: ARCHIVED,
      send: () => inbox('patch', `/${unread._id}/archive`),
      removed: () => [unread],
    },
    {
      name: 'archive all through the Inbox API',
      event: ARCHIVED,
      send: () => inbox('post', '/archive'),
      removed: () => [unread, read],
    },
    {
      name: 'archive all read through the Inbox API',
      event: ARCHIVED,
      send: () => inbox('post', '/read-archive'),
      removed: () => [read],
    },
    {
      name: 'delete one through the Inbox API',
      event: DELETED,
      send: () => inbox('delete', `/${unread._id}/delete`),
      removed: () => [unread],
    },
    {
      name: 'delete all through the Inbox API',
      event: DELETED,
      send: () => inbox('post', '/delete'),
      removed: () => [unread, read],
    },
    {
      name: 'archive one through the subscribers API',
      event: ARCHIVED,
      send: () => subscriberApi('patch', `/${unread._id}/archive`),
      removed: () => [unread],
    },
    {
      name: 'archive all through the subscribers API',
      event: ARCHIVED,
      send: () => subscriberApi('post', '/archive'),
      removed: () => [unread, read],
    },
    {
      name: 'delete one through the subscribers API',
      event: DELETED,
      send: () => subscriberApi('delete', `/${unread._id}`),
      removed: () => [unread],
    },
    {
      name: 'delete a message through the messages API',
      event: DELETED,
      send: () => session.testAgent.delete(`/v1/messages/${unread._id}`),
      removed: () => [unread],
    },
    {
      name: 'delete the messages of a transaction',
      event: DELETED,
      send: () => session.testAgent.delete(`/v1/messages/transaction/${unread.transactionId}`),
      removed: () => [unread, read],
    },
  ];

  for (const { name, event, send, removed } of endpoints) {
    it(`should tell the open Inbox which notifications left it: ${name}`, async () => {
      const { status } = await send();

      expect(status).to.be.oneOf([200, 204]);
      const inboxOfSubscriber = {
        userId: session.subscriberProfile?._id,
        _environmentId: session.environment._id,
        _organizationId: session.organization._id,
        contextKeys: [],
      };
      const [removal, unreadCount, ...others] = sentJobs().map(({ data }) => data);
      expect(removal).to.deep.include({ ...inboxOfSubscriber, event });
      expect(removal?.payload?.notificationIds).to.have.members(removed().map(({ _id }) => _id));
      expect(unreadCount).to.deep.equal({ ...inboxOfSubscriber, event: UNREAD });
      expect(others).to.deep.equal([]);
    });
  }

  it('should reach the Inbox of the notification when the API request leaves its context out', async () => {
    const inContext = await createMessage({ contextKeys: ['tenant:acme'] });

    await subscriberApi('patch', `/${inContext._id}/archive`);

    expect(sentJobs().map(({ data }) => [data?.event, data?.contextKeys])).to.deep.equal([
      [ARCHIVED, ['tenant:acme']],
      [UNREAD, ['tenant:acme']],
    ]);
  });

  it('should announce every notification when more than 100 are archived at once', async () => {
    await Promise.all(Array.from({ length: 120 }, () => createMessage()));

    await inbox('post', '/archive');

    expect(sentJobs()[0].data?.payload?.notificationIds).to.have.lengthOf(122);
  });

  it('should leave notifications that are already archived alone', async () => {
    const archivedAt = new Date('2026-01-01T00:00:00.000Z').toISOString();
    const archived = await createMessage({ archived: true, archivedAt });

    await inbox('post', '/archive');

    expect(sentJobs()[0].data?.payload?.notificationIds).to.have.members([unread._id, read._id]);
    const stored = await messageRepository.findOne({ _id: archived._id, _environmentId: session.environment._id });
    expect(new Date(stored?.archivedAt ?? 0).toISOString()).to.equal(archivedAt);
  });

  it('should send nothing when only messages of another channel are deleted', async () => {
    await session.testAgent.delete(`/v1/messages/transaction/${unread.transactionId}?channel=email`);

    expect(sentJobs()).to.deep.equal([]);
  });

  const sentUpdates = () =>
    sentJobs().flatMap(({ data }) => (data?.event === UPDATED ? [data.payload as Record<string, any>] : []));

  const updates: Array<{
    name: string;
    send: () => PromiseLike<{ status: number }>;
    changes: Record<string, unknown>;
  }> = [
    {
      name: 'read through the Inbox API',
      send: () => inbox('patch', `/${unread._id}/read`),
      changes: { isRead: true, isSeen: true },
    },
    {
      name: 'read through the subscribers API',
      send: () => subscriberApi('patch', `/${unread._id}/read`),
      changes: { isRead: true, isSeen: true },
    },
    {
      name: 'unread through the subscribers API',
      send: () => subscriberApi('patch', `/${read._id}/unread`),
      changes: { isRead: false, isSeen: true },
    },
    {
      name: 'unarchive through the subscribers API',
      send: async () => {
        await subscriberApi('patch', `/${read._id}/archive`);

        return subscriberApi('patch', `/${read._id}/unarchive`);
      },
      changes: { isArchived: false, archivedAt: null },
    },
  ];

  for (const { name, send, changes } of updates) {
    it(`should tell the open Inbox what changed, with the notification: ${name}`, async () => {
      const { status } = await send();

      expect(status).to.equal(200);
      const [{ changes: sent, notification, notificationIds }, ...others] = sentUpdates();
      const { readAt, ...statusChanges } = sent;
      expect(statusChanges).to.deep.equal(changes);
      expect(notificationIds).to.deep.equal([notification.id]);
      expect(notification).to.include(sent.isRead === undefined ? { isArchived: false } : { isRead: sent.isRead });
      expect(others).to.deep.equal([]);
      expect(sentJobs().at(-1)?.data?.event).to.equal(UNREAD);
    });
  }

  it('should tell the open Inbox about every notification that "read all" changed, and only about those', async () => {
    await Promise.all(Array.from({ length: 120 }, () => createMessage()));

    await subscriberApi('post', '/read');

    const [update, ...others] = sentUpdates();
    expect(update.notificationIds).to.have.lengthOf(121);
    expect(update.notificationIds).to.not.include(read._id);
    expect(update.changes).to.include({ isSeen: true, isRead: true });
    expect(update.notification).to.equal(undefined);
    expect(others).to.deep.equal([]);
  });

  for (const { name, send } of [
    {
      name: 'by id through the Inbox API',
      send: () => inbox('post', '/seen').send({ notificationIds: [unread._id, read._id] }),
    },
    {
      name: 'all through the subscribers API',
      send: () => subscriberApi('post', '/seen'),
    },
  ]) {
    it(`should tell the open Inbox only what was not seen before: ${name}`, async () => {
      await messageRepository.update(
        { _id: read._id, _environmentId: session.environment._id },
        { $set: { seen: true } }
      );

      await send();

      const [{ data: update }, { data: count }] = sentJobs();
      expect(update).to.deep.include({ event: UPDATED, contextKeys: [] });
      const { notification, ...payload } = (update?.payload ?? {}) as Record<string, unknown>;
      expect(notification).to.deep.include({ id: unread._id, isSeen: true });
      expect(payload).to.deep.equal({ notificationIds: [unread._id], changes: { isSeen: true } });
      expect(count).to.deep.include({ event: UNSEEN, contextKeys: [] });

      addBulk.resetHistory();
      await send();
      expect(sentJobs()).to.deep.equal([]);
    });
  }

  it('should tell the open Inbox about notifications marked through the v1 API', async () => {
    const v1 = (path: string, body: object) =>
      session.testAgent.post(`/v1/subscribers/${session.subscriberId}/messages/${path}`).send(body);

    await v1('mark-as', { messageId: unread._id, markAs: 'read' });
    await v1('mark-all', { markAs: 'unread' });

    const [marked, all] = sentUpdates();
    expect(marked).to.deep.include({ notificationIds: [unread._id] });
    expect(marked.changes).to.include({ isRead: true });
    expect(all.notificationIds).to.have.members([unread._id, read._id]);
    expect(all.changes).to.deep.equal({ isSeen: true, isRead: false, readAt: null });

    addBulk.resetHistory();
    await v1('mark-as', { messageId: read._id, markAs: 'unseen' });
    await v1('mark-all', { markAs: 'seen' });

    expect(sentUpdates()).to.deep.equal([
      { notificationIds: [read._id], changes: { isSeen: false } },
      { notificationIds: [read._id], changes: { isSeen: true } },
    ]);
    expect(sentJobs().filter(({ data }) => data?.event === UNSEEN)).to.have.length(2);
  });
});
