import { BaseRepository, IntegrationRepository, MessageRepository } from '@novu/dal';
import {
  ButtonTypeEnum,
  ChannelCTATypeEnum,
  ChannelTypeEnum,
  ChatProviderIdEnum,
  PushProviderIdEnum,
} from '@novu/shared';
import { UserSession } from '@novu/testing';

export const PROFILE = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
  phone: '+15550100',
  avatar: 'https://example.com/ada.png',
  locale: 'en-GB',
  timezone: 'Europe/London',
  data: { plan: 'pro', seats: 3 },
};

/** A subscriber with a full profile and custom data, created by the signed-in member in the current environment. */
export async function createSubscriber(session: UserSession, subscriberId = `hidden-${Date.now()}`) {
  const { body } = await session.testAgent
    .post('/v2/subscribers')
    .send({ subscriberId, ...PROFILE })
    .expect(201);

  return body.data as { _id: string; subscriberId: string };
}

/** An active FCM integration in the current environment, so the v1 credentials routes accept device tokens. */
export async function createPushIntegration(session: UserSession): Promise<void> {
  await new IntegrationRepository().create({
    _environmentId: session.environment._id,
    _organizationId: session.organization._id,
    providerId: PushProviderIdEnum.FCM,
    channel: ChannelTypeEnum.PUSH,
    credentials: {},
    active: true,
    identifier: `fcm-${Date.now()}`,
  });
}

/** An active Mattermost integration in the current environment, so the v1 credentials routes accept a webhook. */
export async function createMattermostIntegration(session: UserSession): Promise<void> {
  await new IntegrationRepository().create({
    _environmentId: session.environment._id,
    _organizationId: session.organization._id,
    providerId: ChatProviderIdEnum.Mattermost,
    channel: ChannelTypeEnum.CHAT,
    credentials: {},
    active: true,
    identifier: `mattermost-${Date.now()}`,
  });
}

/** An in-app message for a subscriber, stored as the worker stores one. No worker runs in these tests. */
export async function storeInAppMessage(session: UserSession, subscriber: { _id: string }) {
  return new MessageRepository().create({
    _environmentId: session.environment._id,
    _organizationId: session.organization._id,
    _subscriberId: subscriber._id,
    _templateId: BaseRepository.createObjectId(),
    _messageTemplateId: BaseRepository.createObjectId(),
    _notificationId: BaseRepository.createObjectId(),
    _jobId: BaseRepository.createObjectId(),
    channel: ChannelTypeEnum.IN_APP,
    transactionId: `transaction-${Date.now()}`,
    templateIdentifier: 'welcome',
    subject: 'Welcome, Ada',
    content: 'Your code is 424242',
    payload: { otp: '424242', city: 'London' },
    data: { orderId: 'order-1' },
    cta: {
      type: ChannelCTATypeEnum.REDIRECT,
      data: { url: 'https://example.com/orders/order-1' },
      action: {
        buttons: [{ type: ButtonTypeEnum.PRIMARY, content: 'Open order', url: 'https://example.com/orders/order-1' }],
      },
    },
    seen: false,
    read: false,
    archived: false,
  });
}
