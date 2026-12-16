import { BaseRepository, IntegrationRepository, MessageRepository } from '@novu/dal';
import {
  ALL_PERMISSIONS,
  ApiServiceLevelEnum,
  ButtonTypeEnum,
  ChannelCTATypeEnum,
  ChannelTypeEnum,
  type IOrganizationDataPrivacySettings,
  MemberRoleEnum,
  PushProviderIdEnum,
  ROLE_PERMISSIONS,
} from '@novu/shared';
import { UserSession } from '@novu/testing';

const DATA_PRIVACY_ENV = ['NOVU_ENTERPRISE', 'IS_SELF_HOSTED', 'IS_DATA_PRIVACY_ENABLED', 'IS_RBAC_ENABLED'] as const;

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

/**
 * Turns on what Hide needs for each test of the enclosing `describe`: Enterprise loaded, the rollout flag and RBAC.
 * The variables come back as they were after each test.
 */
export function useDataPrivacyEnv(): void {
  const saved: Partial<Record<(typeof DATA_PRIVACY_ENV)[number], string>> = {};

  beforeEach(() => {
    for (const name of DATA_PRIVACY_ENV) {
      saved[name] = process.env[name];
    }
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.IS_SELF_HOSTED;
    process.env.IS_DATA_PRIVACY_ENABLED = 'true';
    process.env.IS_RBAC_ENABLED = 'true';
  });

  afterEach(() => {
    for (const name of DATA_PRIVACY_ENV) {
      if (saved[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = saved[name];
      }
    }
  });
}

/** An Enterprise organization in Production with Hide on, signed in as the Owner who turned it on. */
export async function createHiddenSession(hide: IOrganizationDataPrivacySettings['hide'] = {}): Promise<UserSession> {
  const session = new UserSession();
  await session.initialize();
  await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
  await session.switchToProdEnvironment();
  await session.testAgent
    .patch('/v1/organizations/settings/data-privacy')
    .send({ hide: { ...hide, enabled: true } })
    .expect(200);

  return session;
}

export function signInAsAuthor(session: UserSession) {
  return session.updateEETokenClaims({
    org_role: MemberRoleEnum.AUTHOR,
    org_permissions: ROLE_PERMISSIONS[MemberRoleEnum.AUTHOR],
  });
}

export function signInAsOwner(session: UserSession) {
  return session.updateEETokenClaims({ org_role: MemberRoleEnum.OWNER, org_permissions: ALL_PERMISSIONS });
}

/** The current environment's secret key, as an `Authorization` header. */
export function apiKeyHeader(session: UserSession): string {
  return `ApiKey ${session.environment.apiKeys[0].key}`;
}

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
