import { Novu } from '@novu/api';
import { createContextHash, createHash } from '@novu/application-generic';
import { MessageEntity, MessageRepository, NotificationTemplateEntity, SubscriberRepository } from '@novu/dal';
import { ButtonTypeEnum, ChannelTypeEnum, ContextPayload, MessageActionStatusEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import axios from 'axios';
import { expect } from 'chai';
import { initNovuClassSdk } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';

/**
 * The legacy widget routes accept any subscriber session, including inbox sessions that carry tenant context keys.
 * Every widget read and write must stay inside the session context (exact match), so messages of another context,
 * an overlapping context or the default context are never returned or changed.
 */
describe('Legacy widget context isolation #novu-v0', () => {
  const messageRepository = new MessageRepository();
  const baseUrl = () => `http://127.0.0.1:${process.env.PORT}/v1/widgets`;
  const tenantContext: Record<string, string> = { tenant: 'acme' };

  let session: UserSession;
  let template: NotificationTemplateEntity;
  let novuClient: Novu;
  let subscriberId: string;
  let subscriberInternalId: string;
  let widgetToken: string;
  let tenantToken: string;
  let defaultMessage: MessageEntity;
  let tenantMessage: MessageEntity;
  let overlappingMessage: MessageEntity;
  let otherTenantMessage: MessageEntity;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    novuClient = initNovuClassSdk(session);
    subscriberId = SubscriberRepository.createObjectId();
    template = await session.createTemplate({ noFeedId: true });

    const widgetSession = await initializeWidgetSession(subscriberId);
    widgetToken = widgetSession.token;
    subscriberInternalId = widgetSession.profile._id;
    tenantToken = await initializeTenantInboxSession(subscriberId, tenantContext);

    await trigger();
    await trigger(tenantContext);
    await trigger({ tenant: 'acme', app: 'dashboard' });
    await trigger({ tenant: 'other-tenant' });
    await session.waitForJobCompletion(template._id);

    const messages = await findInAppMessages();
    expect(messages).to.have.length(4);

    const byContext = (keys: string[]) =>
      messages.find(
        (message) => [...(message.contextKeys ?? [])].sort().join(',') === [...keys].sort().join(',')
      ) as MessageEntity;

    defaultMessage = byContext([]);
    tenantMessage = byContext(['tenant:acme']);
    overlappingMessage = byContext(['tenant:acme', 'app:dashboard']);
    otherTenantMessage = byContext(['tenant:other-tenant']);

    for (const message of [defaultMessage, tenantMessage, overlappingMessage, otherTenantMessage]) {
      expect(message).to.be.ok;
    }
  });

  describe('default context widget session', () => {
    it('should list and count only messages without a context', async () => {
      const feed = await axios.get(`${baseUrl()}/notifications/feed`, auth(widgetToken));
      expect(feed.data.data.map((message) => message._id)).to.deep.equal([defaultMessage._id]);

      const count = await axios.get(`${baseUrl()}/notifications/count?read=false`, auth(widgetToken));
      expect(count.data.data.count).to.equal(1);
    });

    it('should mark all as read and seen only in the default context', async () => {
      await axios.post(`${baseUrl()}/messages/read`, {}, auth(widgetToken));
      await axios.post(`${baseUrl()}/messages/seen`, {}, auth(widgetToken));

      const updatedDefault = await findMessage(defaultMessage._id);
      expect(updatedDefault?.read).to.equal(true);
      expect(updatedDefault?.seen).to.equal(true);
      await expectUntouched([tenantMessage, overlappingMessage, otherTenantMessage]);
    });

    it('should not mark or return a message of another context by id', async () => {
      const markAs = await axios.post(
        `${baseUrl()}/messages/mark-as`,
        { messageId: [tenantMessage._id], markAs: 'read' },
        auth(widgetToken)
      );
      expect(markAs.data.data).to.deep.equal([]);

      const legacyMarkAs = await axios.post(
        `${baseUrl()}/messages/markAs`,
        { messageId: tenantMessage._id, mark: { read: true, seen: true } },
        auth(widgetToken)
      );
      expect(legacyMarkAs.data.data).to.deep.equal([]);

      await expectUntouched([tenantMessage]);
    });

    it('should delete only messages without a context', async () => {
      await axios.delete(`${baseUrl()}/messages/${tenantMessage._id}`, auth(widgetToken));
      await axios.post(`${baseUrl()}/messages/bulk/delete`, { messageIds: [tenantMessage._id] }, auth(widgetToken));
      expect(await findMessage(tenantMessage._id)).to.be.ok;

      await axios.delete(`${baseUrl()}/messages`, auth(widgetToken));

      expect(await findMessage(defaultMessage._id)).to.not.be.ok;
      await expectPresent([tenantMessage, overlappingMessage, otherTenantMessage]);
    });
  });

  describe('tenant inbox session on the widget routes', () => {
    it('should list and count only messages in the exact session context', async () => {
      const feed = await axios.get(`${baseUrl()}/notifications/feed`, auth(tenantToken));
      expect(feed.data.data.map((message) => message._id)).to.deep.equal([tenantMessage._id]);

      const count = await axios.get(`${baseUrl()}/notifications/count?read=false`, auth(tenantToken));
      expect(count.data.data.count).to.equal(1);
    });

    it('should mark all as read only in the exact session context', async () => {
      await axios.post(`${baseUrl()}/messages/read`, {}, auth(tenantToken));

      expect((await findMessage(tenantMessage._id))?.read).to.equal(true);
      await expectUntouched([defaultMessage, overlappingMessage, otherTenantMessage]);
    });

    it('should mark by id only messages in the exact session context', async () => {
      const blocked = await axios.post(
        `${baseUrl()}/messages/mark-as`,
        { messageId: [defaultMessage._id, overlappingMessage._id, otherTenantMessage._id], markAs: 'read' },
        auth(tenantToken)
      );
      expect(blocked.data.data).to.deep.equal([]);
      await expectUntouched([defaultMessage, overlappingMessage, otherTenantMessage]);

      const allowed = await axios.post(
        `${baseUrl()}/messages/mark-as`,
        { messageId: [tenantMessage._id], markAs: 'read' },
        auth(tenantToken)
      );
      expect(allowed.data.data.map((message) => message._id)).to.deep.equal([tenantMessage._id]);
      expect((await findMessage(tenantMessage._id))?.read).to.equal(true);
    });

    it('should delete only messages in the exact session context', async () => {
      await axios.post(
        `${baseUrl()}/messages/bulk/delete`,
        { messageIds: [defaultMessage._id, overlappingMessage._id, otherTenantMessage._id] },
        auth(tenantToken)
      );
      await expectPresent([defaultMessage, overlappingMessage, otherTenantMessage]);

      await axios.delete(`${baseUrl()}/messages`, auth(tenantToken));

      expect(await findMessage(tenantMessage._id)).to.not.be.ok;
      await expectPresent([defaultMessage, overlappingMessage, otherTenantMessage]);
    });

    it('should update message actions only in the exact session context', async () => {
      const blocked = await postAction(overlappingMessage._id, tenantToken);
      expect(blocked.status).to.equal(400);
      expect(blocked.data.data).to.not.be.ok;
      expect((await findMessage(overlappingMessage._id))?.cta?.action?.status).to.not.equal(
        MessageActionStatusEnum.DONE
      );

      const allowed = await postAction(tenantMessage._id, tenantToken);
      expect(allowed.status).to.equal(201);
      expect(allowed.data.data._id).to.equal(tenantMessage._id);
      expect((await findMessage(tenantMessage._id))?.cta?.action?.status).to.equal(MessageActionStatusEnum.DONE);
    });

    it('should not update message actions of another subscriber', async () => {
      const otherSubscriber = await initializeWidgetSession(SubscriberRepository.createObjectId());

      const blocked = await postAction(defaultMessage._id, otherSubscriber.token);
      expect(blocked.status).to.equal(400);
      expect(blocked.data.data).to.not.be.ok;
      expect((await findMessage(defaultMessage._id))?.cta?.action?.status).to.not.equal(MessageActionStatusEnum.DONE);
    });
  });

  async function initializeWidgetSession(widgetSubscriberId: string) {
    const { body } = await session.testAgent
      .post('/v1/widgets/session/initialize')
      .send({ applicationIdentifier: session.environment.identifier, subscriberId: widgetSubscriberId })
      .expect(201);

    return body.data as { token: string; profile: { _id: string } };
  }

  async function initializeTenantInboxSession(inboxSubscriberId: string, context: ContextPayload) {
    const secretKey = session.environment.apiKeys[0].key;
    const { body } = await session.testAgent
      .post('/v1/inbox/session')
      .send({
        applicationIdentifier: session.environment.identifier,
        subscriberId: inboxSubscriberId,
        subscriberHash: createHash(secretKey, inboxSubscriberId),
        context,
        contextHash: createContextHash(secretKey, context),
      })
      .expect(201);

    expect(body.data.contextKeys).to.deep.equal(['tenant:acme']);

    return body.data.token as string;
  }

  function trigger(context?: Record<string, string>) {
    return novuClient.trigger({
      workflowId: template.triggers[0].identifier,
      to: subscriberId,
      ...(context && { context }),
    });
  }

  function postAction(messageId: string, token: string) {
    return axios.post(
      `${baseUrl()}/messages/${messageId}/actions/${ButtonTypeEnum.PRIMARY}`,
      { status: MessageActionStatusEnum.DONE },
      { ...auth(token), validateStatus: () => true }
    );
  }

  function auth(token: string) {
    return { headers: { Authorization: `Bearer ${token}` } };
  }

  async function expectUntouched(messages: MessageEntity[]) {
    for (const message of messages) {
      const current = await findMessage(message._id);
      expect(current?.read, `message ${message._id} read`).to.equal(false);
      expect(current?.seen, `message ${message._id} seen`).to.equal(false);
    }
  }

  async function expectPresent(messages: MessageEntity[]) {
    for (const message of messages) {
      expect(await findMessage(message._id), `message ${message._id} present`).to.be.ok;
    }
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
