import { Novu } from '@novu/api';
import { MessageEntity, MessageRepository, NotificationTemplateEntity, SubscriberRepository } from '@novu/dal';
import { ChannelTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import axios from 'axios';
import { expect } from 'chai';
import { initNovuClassSdk } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';

/**
 * The legacy widget session carries the session context keys (an empty context for `/widgets/session/initialize`).
 * Every widget read and write must stay inside that context, so messages of another context are never touched.
 */
describe('Legacy widget context isolation #novu-v0', () => {
  const messageRepository = new MessageRepository();
  const baseUrl = () => `http://127.0.0.1:${process.env.PORT}/v1/widgets`;

  let session: UserSession;
  let template: NotificationTemplateEntity;
  let novuClient: Novu;
  let subscriberId: string;
  let subscriberToken: string;
  let subscriberInternalId: string;
  let defaultMessage: MessageEntity;
  let otherContextMessage: MessageEntity;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    novuClient = initNovuClassSdk(session);
    subscriberId = SubscriberRepository.createObjectId();
    template = await session.createTemplate({ noFeedId: true });

    const { body } = await session.testAgent
      .post('/v1/widgets/session/initialize')
      .send({ applicationIdentifier: session.environment.identifier, subscriberId })
      .expect(201);

    subscriberToken = body.data.token;
    subscriberInternalId = body.data.profile._id;

    await novuClient.trigger({ workflowId: template.triggers[0].identifier, to: subscriberId });
    await novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      context: { tenant: 'other-tenant' },
    });
    await session.waitForJobCompletion(template._id);

    const messages = await findInAppMessages();
    expect(messages).to.have.length(2);

    defaultMessage = messages.find((message) => !message.contextKeys?.length) as MessageEntity;
    otherContextMessage = messages.find((message) => message.contextKeys?.length) as MessageEntity;
    expect(defaultMessage).to.be.ok;
    expect(otherContextMessage).to.be.ok;
  });

  it('should list and count only the session context messages', async () => {
    const feed = await axios.get(`${baseUrl()}/notifications/feed`, authHeaders());
    expect(feed.data.data.map((message) => message._id)).to.deep.equal([defaultMessage._id]);

    const count = await axios.get(`${baseUrl()}/notifications/count?read=false`, authHeaders());
    expect(count.data.data.count).to.equal(1);
  });

  it('should mark all as read and seen only in the session context', async () => {
    await axios.post(`${baseUrl()}/messages/read`, {}, authHeaders());
    await axios.post(`${baseUrl()}/messages/seen`, {}, authHeaders());

    const updatedDefault = await findMessage(defaultMessage._id);
    const untouchedOther = await findMessage(otherContextMessage._id);

    expect(updatedDefault?.read).to.equal(true);
    expect(updatedDefault?.seen).to.equal(true);
    expect(untouchedOther?.read).to.equal(false);
    expect(untouchedOther?.seen).to.equal(false);
  });

  it('should not mark or return a message of another context by id', async () => {
    const markAs = await axios.post(
      `${baseUrl()}/messages/mark-as`,
      { messageId: [otherContextMessage._id], markAs: 'read' },
      authHeaders()
    );
    expect(markAs.data.data).to.deep.equal([]);

    const legacyMarkAs = await axios.post(
      `${baseUrl()}/messages/markAs`,
      { messageId: otherContextMessage._id, mark: { read: true, seen: true } },
      authHeaders()
    );
    expect(legacyMarkAs.data.data).to.deep.equal([]);

    const untouchedOther = await findMessage(otherContextMessage._id);
    expect(untouchedOther?.read).to.equal(false);
    expect(untouchedOther?.seen).to.equal(false);
  });

  it('should delete only the session context messages', async () => {
    await axios.delete(`${baseUrl()}/messages/${otherContextMessage._id}`, authHeaders());
    await axios.post(`${baseUrl()}/messages/bulk/delete`, { messageIds: [otherContextMessage._id] }, authHeaders());
    expect(await findMessage(otherContextMessage._id)).to.be.ok;

    await axios.delete(`${baseUrl()}/messages`, authHeaders());

    expect(await findMessage(defaultMessage._id)).to.not.be.ok;
    expect(await findMessage(otherContextMessage._id)).to.be.ok;
  });

  function authHeaders() {
    return { headers: { Authorization: `Bearer ${subscriberToken}` } };
  }

  function findInAppMessages() {
    return messageRepository.find({
      _environmentId: session.environment._id,
      _subscriberId: subscriberInternalId,
      channel: ChannelTypeEnum.IN_APP,
    });
  }

  function findMessage(messageId: string) {
    return messageRepository.findOne({
      _environmentId: session.environment._id,
      _subscriberId: subscriberInternalId,
      _id: messageId,
    });
  }
});
