import { MessageRepository } from '@novu/dal';
import { ChannelTypeEnum, ContextPayload } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const ACME = ['app:billing', 'tenant:acme'];
const GLOBEX = ['app:billing', 'tenant:globex'];

describe('Context of the notifications count #novu-v2', () => {
  const messageRepository = new MessageRepository();
  let session: UserSession;

  const createMessages = async (count: number, contextKeys: string[]) => {
    for (let i = 0; i < count; i += 1) {
      await messageRepository.create({
        _environmentId: session.environment._id,
        _organizationId: session.organization._id,
        _subscriberId: session.subscriberProfile?._id,
        _templateId: MessageRepository.createObjectId(),
        _notificationId: MessageRepository.createObjectId(),
        channel: ChannelTypeEnum.IN_APP,
        content: 'content',
        transactionId: 'transaction-1',
        contextKeys,
        seen: false,
        read: false,
        archived: false,
      });
    }
  };

  const countInApi = async (filters: object[]) => {
    const { body } = await session.testAgent
      .get(`/v2/subscribers/${session.subscriberId}/notifications/count`)
      .query({ filters: JSON.stringify(filters) })
      .expect(200);

    return body.data.map(({ count }) => count);
  };

  const countInInbox = async (context: ContextPayload | undefined, filters: object[]) => {
    const { body: inbox } = await session.testAgent
      .post('/v1/inbox/session')
      .send({
        applicationIdentifier: session.environment.identifier,
        subscriberId: session.subscriberId,
        context,
      })
      .expect(201);

    const { body } = await session.testAgent
      .get('/v1/inbox/notifications/count')
      .query({ filters: JSON.stringify(filters) })
      .set('Authorization', `Bearer ${inbox.data.token}`)
      .expect(200);

    return body.data.map(({ count }) => count);
  };

  before(async () => {
    session = new UserSession();
    await session.initialize();

    await createMessages(3, ACME);
    await createMessages(2, GLOBEX);
    await createMessages(1, []);
  });

  it('should count only the notifications with exactly the context keys of each v2 filter', async () => {
    const counts = await countInApi([
      { contextKeys: ACME },
      { contextKeys: [...GLOBEX].reverse() },
      { contextKeys: ['app:billing'] },
      { contextKeys: [] },
    ]);

    expect(counts).to.deep.equal([3, 2, 0, 1]);
  });

  it('should count the notifications of every context when a v2 filter has no context keys', async () => {
    expect(await countInApi([{}, { read: false }, { contextKeys: null }])).to.deep.equal([6, 6, 6]);
  });

  it('should count only the context of the Inbox session, whatever context keys a filter has', async () => {
    const filters = [{}, { contextKeys: ACME }, { contextKeys: GLOBEX }, { contextKeys: [] }, { contextKeys: null }];

    expect(await countInInbox({ app: 'billing', tenant: 'acme' }, filters)).to.deep.equal([3, 3, 3, 3, 3]);
    expect(await countInInbox(undefined, filters)).to.deep.equal([1, 1, 1, 1, 1]);
  });
});
