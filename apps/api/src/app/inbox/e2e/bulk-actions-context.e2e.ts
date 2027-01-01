import { MessageEntity, MessageRepository } from '@novu/dal';
import { ChannelTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const ACME = ['app:billing', 'tenant:acme'];

/** The context keys of each notification. The ones from before contexts do not have the field. */
const NOTIFICATIONS: Record<string, string[] | undefined> = {
  'no context': [],
  'from before contexts': undefined,
  'the same keys': ACME,
  'only one of the keys': ['tenant:acme'],
  'one key more': ['app:billing', 'region:eu', 'tenant:acme'],
  'one key in common': ['app:billing', 'tenant:globex'],
};

const WITHOUT_CONTEXT = ['no context', 'from before contexts'];
const EVERY_NOTIFICATION = Object.keys(NOTIFICATIONS);

/** Matches every notification, so that only the context decides which of them change. */
const FILTERS = {
  tags: { and: [{ or: ['invoices'] }, { or: ['monthly'] }] },
  data: JSON.stringify({ paid: false }),
};

describe('Context of the notification bulk actions #novu-v2', () => {
  const messageRepository = new MessageRepository();
  let session: UserSession;
  let acmeToken: string;
  let messages: MessageEntity[];

  const ofSubscriber = () => ({
    _environmentId: session.environment._id,
    _subscriberId: session.subscriberProfile?._id,
  });

  const createNotifications = async (overrides: Partial<MessageEntity>) => {
    await messageRepository.delete(ofSubscriber());

    messages = await Promise.all(
      Object.entries(NOTIFICATIONS).map(([name, contextKeys]) =>
        messageRepository.create({
          ...ofSubscriber(),
          _organizationId: session.organization._id,
          _templateId: MessageRepository.createObjectId(),
          _notificationId: MessageRepository.createObjectId(),
          channel: ChannelTypeEnum.IN_APP,
          content: name,
          contextKeys,
          transactionId: 'transaction-1',
          tags: ['invoices', 'monthly'],
          data: { paid: false },
          seen: false,
          read: false,
          archived: false,
          ...overrides,
        })
      )
    );
  };

  /** Every bulk action deletes a message or marks it as seen, so a message that is still unseen was left alone. */
  const changedNotifications = async () => {
    const unchanged = await messageRepository.find({ ...ofSubscriber(), seen: false });
    const unchangedNames = unchanged.map(({ content }) => content);

    return EVERY_NOTIFICATION.filter((name) => !unchangedNames.includes(name));
  };

  const inbox = (token: string, path: string, body: object) =>
    session.testAgent.post(`/v1/inbox/notifications/${path}`).set('Authorization', `Bearer ${token}`).send(body);

  const v2 = (path: string, body: object) =>
    session.testAgent.post(`/v2/subscribers/${session.subscriberId}/notifications/${path}`).send(body);

  before(async () => {
    session = new UserSession();
    await session.initialize();

    const { body } = await session.testAgent
      .post('/v1/inbox/session')
      .send({
        applicationIdentifier: session.environment.identifier,
        subscriberId: session.subscriberId,
        context: { app: 'billing', tenant: 'acme' },
      })
      .expect(201);
    acmeToken = body.data.token;
  });

  const callers: Array<{
    name: string;
    send: (path: string, body: object) => PromiseLike<{ status: number }>;
    changes: string[];
  }> = [
    {
      name: 'an Inbox without a context',
      send: (path, body) => inbox(session.subscriberToken, path, body),
      changes: WITHOUT_CONTEXT,
    },
    {
      name: 'an Inbox with a context',
      send: (path, body) => inbox(acmeToken, path, body),
      changes: ['the same keys'],
    },
    {
      name: 'a v2 request with context keys, in any order',
      send: (path, body) => v2(path, { ...body, contextKeys: [...ACME].reverse() }),
      changes: ['the same keys'],
    },
    {
      name: 'a v2 request with an empty list of context keys',
      send: (path, body) => v2(path, { ...body, contextKeys: [] }),
      changes: WITHOUT_CONTEXT,
    },
    {
      name: 'a v2 request without context keys',
      send: (path, body) => v2(path, body),
      changes: EVERY_NOTIFICATION,
    },
    {
      name: 'a v2 request with null as the context keys',
      send: (path, body) => v2(path, { ...body, contextKeys: null }),
      changes: EVERY_NOTIFICATION,
    },
  ];

  const actions: Array<{ name: string; path: string; body?: () => object }> = [
    { name: 'mark all as seen', path: 'seen' },
    { name: 'mark all as read', path: 'read' },
    { name: 'archive all', path: 'archive' },
    { name: 'archive all read', path: 'read-archive' },
    { name: 'delete all', path: 'delete' },
    { name: 'archive all that match tags and data', path: 'archive', body: () => FILTERS },
    { name: 'delete all that match tags and data', path: 'delete', body: () => FILTERS },
    { name: 'mark as seen by id', path: 'seen', body: () => ({ notificationIds: messages.map(({ _id }) => _id) }) },
  ];

  for (const { name: caller, send, changes } of callers) {
    for (const { name: action, path, body } of actions) {
      it(`should change only the notifications in the scope of ${caller}: ${action}`, async () => {
        await createNotifications({ read: path === 'read-archive' });

        const { status } = await send(path, body?.() ?? {});

        expect(status).to.equal(204);
        expect(await changedNotifications()).to.deep.equal(changes);
      });
    }
  }
});
