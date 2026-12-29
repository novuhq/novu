import { createContextHash, createHash } from '@novu/application-generic';
import { MessageEntity, MessageRepository } from '@novu/dal';
import { ChannelTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const { EMAIL, IN_APP, SMS } = ChannelTypeEnum;

const CONTEXT = { app: 'billing', tenant: 'acme' };
const CONTEXT_KEYS = ['app:billing', 'tenant:acme'];

const MESSAGES: Record<string, Partial<MessageEntity>> = {
  'in-app': { contextKeys: [] },
  'in-app from before contexts': {},
  'in-app in the context': { contextKeys: CONTEXT_KEYS },
  'in-app in a part of the context': { contextKeys: ['tenant:acme'] },
  'in-app in a context that shares a key': { contextKeys: ['app:billing', 'tenant:other'] },
  email: { channel: EMAIL, contextKeys: [] },
  'sms in the context': { channel: SMS, contextKeys: CONTEXT_KEYS },
};

/** Matches every message above, so that only the channel and the context decide which of them change. */
const FILTERS = {
  tags: { and: [{ or: ['invoices'] }, { or: ['monthly'] }] },
  data: JSON.stringify({ paid: false }),
};

describe('Scope of the notification bulk actions #novu-v2', () => {
  const messageRepository = new MessageRepository();
  let session: UserSession;
  let contextToken: string;
  let messages: Map<string, MessageEntity>;

  const ofSubscriber = () => ({
    _environmentId: session.environment._id,
    _subscriberId: session.subscriberProfile?._id,
  });

  const createMessages = async (overrides: Partial<MessageEntity>) => {
    await messageRepository.delete(ofSubscriber());
    messages = new Map();

    for (const [name, message] of Object.entries(MESSAGES)) {
      const created = await messageRepository.create({
        ...ofSubscriber(),
        _organizationId: session.organization._id,
        _templateId: MessageRepository.createObjectId(),
        _notificationId: MessageRepository.createObjectId(),
        channel: IN_APP,
        content: name,
        transactionId: 'transaction-1',
        tags: ['invoices', 'monthly'],
        data: { paid: false },
        seen: false,
        read: false,
        archived: false,
        ...message,
        ...overrides,
      });
      messages.set(name, created);
    }
  };

  /** Every bulk action deletes a message or marks it as seen, so a message that is still unseen was left alone. */
  const changedMessages = async () => {
    const unchanged = await messageRepository.find({ ...ofSubscriber(), seen: false });
    const unchangedIds = unchanged.map(({ _id }) => _id);

    return [...messages].filter(([, { _id }]) => !unchangedIds.includes(_id)).map(([name]) => name);
  };

  const inbox = (token: string, path: string, body: object) =>
    session.testAgent.post(`/v1/inbox/notifications/${path}`).set('Authorization', `Bearer ${token}`).send(body);

  const subscriberApi = (path: string, body: object) =>
    session.testAgent.post(`/v2/subscribers/${session.subscriberId}/notifications/${path}`).send(body);

  before(async () => {
    session = new UserSession();
    await session.initialize();

    const secretKey = session.environment.apiKeys[0].key;
    const { body } = await session.testAgent
      .post('/v1/inbox/session')
      .send({
        applicationIdentifier: session.environment.identifier,
        subscriberId: session.subscriberId,
        subscriberHash: createHash(secretKey, session.subscriberId),
        context: CONTEXT,
        contextHash: createContextHash(secretKey, CONTEXT),
      })
      .expect(201);
    contextToken = body.data.token;
  });

  const callers: Array<{
    name: string;
    send: (path: string, body: object) => PromiseLike<{ status: number }>;
    changes: string[];
  }> = [
    {
      name: 'an Inbox without a context',
      send: (path, body) => inbox(session.subscriberToken, path, body),
      changes: ['in-app', 'in-app from before contexts'],
    },
    {
      name: 'an Inbox with a context',
      send: (path, body) => inbox(contextToken, path, body),
      changes: ['in-app in the context'],
    },
    {
      name: 'an API request without context keys',
      send: (path, body) => subscriberApi(path, body),
      changes: Object.keys(MESSAGES).filter((name) => name.startsWith('in-app')),
    },
    {
      name: 'an API request with null as the context keys',
      send: (path, body) => subscriberApi(path, { ...body, contextKeys: null }),
      changes: Object.keys(MESSAGES).filter((name) => name.startsWith('in-app')),
    },
    {
      name: 'an API request with an empty list of context keys',
      send: (path, body) => subscriberApi(path, { ...body, contextKeys: [] }),
      changes: ['in-app', 'in-app from before contexts'],
    },
    {
      name: 'an API request with context keys',
      send: (path, body) => subscriberApi(path, { ...body, contextKeys: CONTEXT_KEYS }),
      changes: ['in-app in the context'],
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
    {
      name: 'mark as seen by id',
      path: 'seen',
      body: () => ({ notificationIds: [...messages.values()].map(({ _id }) => _id) }),
    },
  ];

  for (const { name: caller, send, changes } of callers) {
    for (const { name: action, path, body } of actions) {
      it(`should change only the in-app notifications in the scope of ${caller}: ${action}`, async () => {
        await createMessages({ read: path === 'read-archive' });

        const { status } = await send(path, body?.() ?? {});

        expect(status).to.equal(204);
        expect(await changedMessages()).to.deep.equal(changes);
      });
    }
  }
});
