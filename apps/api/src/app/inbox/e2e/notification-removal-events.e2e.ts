import { IWebSocketBulkJobDto, WebSocketsQueueService } from '@novu/application-generic';
import { MessageEntity, MessageRepository } from '@novu/dal';
import { ChannelTypeEnum, WebSocketEventEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';

const { ARCHIVED, DELETED, UNREAD } = WebSocketEventEnum;

describe('Socket events for archived and deleted notifications #novu-v2', () => {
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
});
