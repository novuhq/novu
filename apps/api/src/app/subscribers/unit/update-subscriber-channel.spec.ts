import { faker } from '@faker-js/faker';
import { Test } from '@nestjs/testing';
import {
  OAuthHandlerEnum,
  SYSTEM_LIMITS,
  UpdateSubscriberChannel,
  UpdateSubscriberChannelCommand,
} from '@novu/application-generic';

import { IntegrationRepository, SubscriberRepository } from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, PushProviderIdEnum } from '@novu/shared';
import { SubscribersService, UserSession } from '@novu/testing';
import { expect } from 'chai';

import { SharedModule } from '../../shared/shared.module';

describe('Update Subscriber channel credentials', () => {
  let updateSubscriberChannelUsecase: UpdateSubscriberChannel;
  let session: UserSession;
  const subscriberRepository = new SubscriberRepository();
  const integrationRepository = new IntegrationRepository();

  // Each test creates its own subscriber.
  before(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SharedModule],
      providers: [UpdateSubscriberChannel],
    }).compile();

    session = new UserSession();
    await session.initialize();

    updateSubscriberChannelUsecase = moduleRef.get<UpdateSubscriberChannel>(UpdateSubscriberChannel);
  });

  it('should add subscriber new discord channel credentials', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const subscriberChannel = {
      providerId: ChatProviderIdEnum.Discord,
      credentials: { webhookUrl: 'newWebhookUrl' },
    };
    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: subscriberChannel.providerId,
        credentials: subscriberChannel.credentials,
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const newChannel = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === subscriberChannel.providerId
    );

    expect(newChannel?.credentials.webhookUrl).to.equal(subscriberChannel.credentials.webhookUrl);
  });

  it('should update subscriber existing slack channel credentials', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: ChatProviderIdEnum.Discord,
        credentials: { webhookUrl: 'webhookUrl' },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const newSlackSubscribersChannel = {
      providerId: ChatProviderIdEnum.Slack,
      credentials: { webhookUrl: 'webhookUrlNew' },
    };
    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: newSlackSubscribersChannel.providerId,
        credentials: newSlackSubscribersChannel.credentials,
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const updatedChannel = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === newSlackSubscribersChannel.providerId
    );

    expect(updatedChannel?.credentials.webhookUrl).to.equal(newSlackSubscribersChannel.credentials.webhookUrl);
  });

  it('should update only webhookUrl on existing slack channel credentials', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();
    const slackIntegration = await integrationRepository.findOne({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      providerId: ChatProviderIdEnum.Slack,
    });

    const newSlackCredentials = {
      providerId: ChatProviderIdEnum.Slack,
      credentials: { webhookUrl: 'new-secret-webhookUrl' },
    };

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: newSlackCredentials.providerId,
        credentials: newSlackCredentials.credentials,
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const newChannel = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === newSlackCredentials.providerId
    );

    expect(newChannel?._integrationId).to.equal(slackIntegration?._id);
    expect(newChannel?.providerId).to.equal('slack');
    expect(newChannel?.credentials.webhookUrl).to.equal('new-secret-webhookUrl');
  });

  it('should update slack channel credentials for a specific integration', async () => {
    const identifier = 'identifier_slack';
    const webhookUrl = 'webhookUrl';
    const integration = await integrationRepository.create({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      identifier,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      credentials: {},
      active: true,
    });
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        integrationIdentifier: identifier,
        providerId: ChatProviderIdEnum.Slack,
        credentials: { webhookUrl },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const updatedChannel = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === ChatProviderIdEnum.Slack && channel._integrationId === integration._id
    );

    expect(updatedChannel?.credentials.webhookUrl).to.equal(webhookUrl);
  });

  it('should not add duplicated token when the operation IS idempotent', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const fcmCredentials = {
      providerId: PushProviderIdEnum.FCM,
      credentials: { deviceTokens: ['token_1', 'token_1'] },
    };

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: fcmCredentials.providerId,
        credentials: fcmCredentials.credentials,
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const addedFcmToken = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === fcmCredentials.providerId
    );

    expect(addedFcmToken?.providerId).to.equal(PushProviderIdEnum.FCM);
    expect(addedFcmToken?.credentials?.deviceTokens?.length).to.equal(1);
    expect(addedFcmToken?.credentials?.deviceTokens).to.deep.equal(['token_1']);
  });

  it('should not add duplicated token when the operation IS NOT idempotent', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const fcmCredentials = {
      providerId: PushProviderIdEnum.FCM,
      credentials: { deviceTokens: ['token_1', 'token_1'] },
    };

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: fcmCredentials.providerId,
        credentials: fcmCredentials.credentials,
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: false,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const addedFcmToken = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === fcmCredentials.providerId
    );

    expect(addedFcmToken?.providerId).to.equal(PushProviderIdEnum.FCM);
    expect(addedFcmToken?.credentials?.deviceTokens?.length).to.equal(2);
    expect(addedFcmToken?.credentials?.deviceTokens).to.deep.equal(['identifier', 'token_1']);
  });

  it('should append to existing device token array when the operation IS NOT idempotent', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const fcmCredentials = {
      providerId: PushProviderIdEnum.FCM,
      credentials: { deviceTokens: ['token_1'] },
    };

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: fcmCredentials.providerId,
        credentials: fcmCredentials.credentials,
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: false,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const addedFcmToken = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === fcmCredentials.providerId
    );

    expect(addedFcmToken?.providerId).to.equal(PushProviderIdEnum.FCM);
    expect(addedFcmToken?.credentials?.deviceTokens?.length).to.equal(2);
    expect(addedFcmToken?.credentials?.deviceTokens).to.deep.equal(['identifier', 'token_1']);
  });

  it('should update deviceTokens with empty array', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const fcmCredentials = {
      providerId: PushProviderIdEnum.FCM,
      credentials: { deviceTokens: ['token_1'] },
    };

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: fcmCredentials.providerId,
        credentials: fcmCredentials.credentials,
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    let updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const addedFcmToken = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === fcmCredentials.providerId
    );

    expect(addedFcmToken?.credentials?.deviceTokens?.length).to.equal(1);
    expect(addedFcmToken?.credentials?.deviceTokens).to.deep.equal(['token_1']);

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: fcmCredentials.providerId,
        credentials: { deviceTokens: [] },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const updatedProviderWithEmptyDeviceToken = updatedSubscriber?.channels?.find(
      (channel) => channel.providerId === fcmCredentials.providerId
    );

    expect(updatedProviderWithEmptyDeviceToken?.credentials?.deviceTokens?.length).to.equal(0);
    expect(updatedProviderWithEmptyDeviceToken?.credentials?.deviceTokens).to.deep.equal([]);
  });

  it('should update deviceTokens with new token after stress adding', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: ['token_1'] },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    let updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    let updateToken = updatedSubscriber?.channels?.find((channel) => channel.providerId === PushProviderIdEnum.FCM);

    expect(updateToken?.credentials?.deviceTokens?.length).to.equal(1);
    expect(updateToken?.credentials?.deviceTokens).to.deep.equal(['token_1']);

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: ['token_1', 'token_2', 'token_2', 'token_3'] },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    updateToken = updatedSubscriber?.channels?.find((channel) => channel.providerId === PushProviderIdEnum.FCM);

    expect(updateToken?.credentials?.deviceTokens?.length).to.equal(3);
    expect(updateToken?.credentials?.deviceTokens).to.deep.equal(['token_1', 'token_2', 'token_3']);

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: ['token_555'] },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    updateToken = updatedSubscriber?.channels?.find((channel) => channel.providerId === PushProviderIdEnum.FCM);

    expect(updateToken?.credentials?.deviceTokens?.length).to.equal(1);
    expect(updateToken?.credentials?.deviceTokens).to.deep.equal(['token_555']);
  });

  it('should update deviceTokens without duplication on channel creation (addChannelToSubscriber)', async () => {
    const subscriberId = SubscriberRepository.createObjectId();
    const test = await subscriberRepository.create({
      firstName: faker.person.firstName(),
      lastName: faker.person.lastName(),
      email: faker.internet.email(),
      phone: faker.phone.number(),
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      subscriberId,
    });

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: session.organization._id,
        subscriberId,
        environmentId: session.environment._id,
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: ['token_1', 'token_1', 'token_1'] },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const updatedSubscriber = await subscriberRepository.findBySubscriberId(session.environment._id, subscriberId);

    const addedFcmToken = updatedSubscriber?.channels?.find((channel) => channel.providerId === PushProviderIdEnum.FCM);

    expect(addedFcmToken?.credentials?.deviceTokens?.length).to.equal(1);
    expect(addedFcmToken?.credentials?.deviceTokens).to.deep.equal(['token_1']);
  });

  it('should reject device tokens exceeding the system limit when creating a new channel', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const tokens = Array.from({ length: SYSTEM_LIMITS.SUBSCRIBER_DEVICE_TOKENS + 1 }, (_, i) => `token_${i}`);

    try {
      await updateSubscriberChannelUsecase.execute(
        UpdateSubscriberChannelCommand.create({
          organizationId: subscriber._organizationId,
          subscriberId: subscriber.subscriberId,
          environmentId: session.environment._id,
          providerId: PushProviderIdEnum.FCM,
          credentials: { deviceTokens: tokens },
          oauthHandler: OAuthHandlerEnum.NOVU,
          isIdempotentOperation: true,
        })
      );
      expect.fail('Should have thrown BadRequestException');
    } catch (error: any) {
      expect(error.response.message).to.contain('Device tokens limit exceeded');
      expect(error.response.limit).to.equal(SYSTEM_LIMITS.SUBSCRIBER_DEVICE_TOKENS);
    }
  });

  it('should reject device tokens exceeding the system limit when appending to existing channel', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const initialTokens = Array.from({ length: 50 }, (_, i) => `token_${i}`);
    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: initialTokens },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const additionalTokens = Array.from({ length: 60 }, (_, i) => `new_token_${i}`);

    try {
      await updateSubscriberChannelUsecase.execute(
        UpdateSubscriberChannelCommand.create({
          organizationId: subscriber._organizationId,
          subscriberId: subscriber.subscriberId,
          environmentId: session.environment._id,
          providerId: PushProviderIdEnum.FCM,
          credentials: { deviceTokens: additionalTokens },
          oauthHandler: OAuthHandlerEnum.NOVU,
          isIdempotentOperation: false,
        })
      );
      expect.fail('Should have thrown BadRequestException');
    } catch (error: any) {
      expect(error.response.message).to.contain('Device tokens limit exceeded');
      expect(error.response.limit).to.equal(SYSTEM_LIMITS.SUBSCRIBER_DEVICE_TOKENS);
    }
  });

  it('should allow device tokens at exactly the system limit', async () => {
    const subscriberService = new SubscribersService(session.organization._id, session.environment._id);
    const subscriber = await subscriberService.createSubscriber();

    const tokens = Array.from({ length: SYSTEM_LIMITS.SUBSCRIBER_DEVICE_TOKENS }, (_, i) => `token_${i}`);

    await updateSubscriberChannelUsecase.execute(
      UpdateSubscriberChannelCommand.create({
        organizationId: subscriber._organizationId,
        subscriberId: subscriber.subscriberId,
        environmentId: session.environment._id,
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: tokens },
        oauthHandler: OAuthHandlerEnum.NOVU,
        isIdempotentOperation: true,
      })
    );

    const updatedSubscriber = await subscriberRepository.findOne({
      _id: subscriber._id,
      _environmentId: subscriber._environmentId,
    });

    const fcmChannel = updatedSubscriber?.channels?.find((channel) => channel.providerId === PushProviderIdEnum.FCM);

    expect(fcmChannel?.credentials?.deviceTokens?.length).to.equal(SYSTEM_LIMITS.SUBSCRIBER_DEVICE_TOKENS);
  });
});
