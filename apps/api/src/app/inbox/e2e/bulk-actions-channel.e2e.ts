import { MessageEntity, MessageRepository } from '@novu/dal';
import { ChannelTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const OTHER_CHANNELS = Object.values(ChannelTypeEnum).filter((channel) => channel !== ChannelTypeEnum.IN_APP);

/** Matches every message, so that only the channel decides which of them change. */
const FILTERS = {
  tags: { and: [{ or: ['invoices'] }, { or: ['monthly'] }] },
  data: JSON.stringify({ paid: false }),
};

describe('Channel of the notification bulk actions #novu-v2', () => {
  const messageRepository = new MessageRepository();
  let session: UserSession;
  let messageIds: string[];

  const ofSubscriber = () => ({
    _environmentId: session.environment._id,
    _subscriberId: session.subscriberProfile?._id,
  });

  const createMessagePerChannel = async (overrides: Partial<MessageEntity>) => {
    await messageRepository.delete(ofSubscriber());

    const messages = await Promise.all(
      Object.values(ChannelTypeEnum).map((channel) =>
        messageRepository.create({
          ...ofSubscriber(),
          _organizationId: session.organization._id,
          _templateId: MessageRepository.createObjectId(),
          _notificationId: MessageRepository.createObjectId(),
          channel,
          content: channel,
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
    messageIds = messages.map(({ _id }) => _id);
  };

  /** Every bulk action deletes a message or marks it as seen, so a message that is still unseen was left alone. */
  const unchangedChannels = async () => {
    const unchanged = await messageRepository.find({ ...ofSubscriber(), seen: false });

    return unchanged.map(({ channel }) => channel);
  };

  before(async () => {
    session = new UserSession();
    await session.initialize();
  });

  const callers: Array<{ name: string; send: (path: string, body: object) => PromiseLike<{ status: number }> }> = [
    {
      name: 'the Inbox',
      send: (path, body) =>
        session.testAgent
          .post(`/v1/inbox/notifications/${path}`)
          .set('Authorization', `Bearer ${session.subscriberToken}`)
          .send(body),
    },
    {
      name: 'the v2 API',
      send: (path, body) =>
        session.testAgent.post(`/v2/subscribers/${session.subscriberId}/notifications/${path}`).send(body),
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
    { name: 'mark as seen by id', path: 'seen', body: () => ({ notificationIds: messageIds }) },
  ];

  for (const { name: caller, send } of callers) {
    for (const { name: action, path, body } of actions) {
      it(`should change only the in-app notifications from ${caller}: ${action}`, async () => {
        await createMessagePerChannel({ read: path === 'read-archive' });

        const { status } = await send(path, body?.() ?? {});

        expect(status).to.equal(204);
        expect(await unchangedChannels()).to.have.members(OTHER_CHANNELS);
      });
    }
  }
});
