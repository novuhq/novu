import { ConflictException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { IntegrationSelectionResult } from '@novu/application-generic';
import {
  AnalyticsService,
  areNovuEmailCredentialsSet,
  areNovuSmsCredentialsSet,
  CalculateLimitNovuIntegration,
  ChatFactory,
  FeatureFlagsService,
  GetNovuProviderCredentials,
} from '@novu/application-generic';
import {
  CommunityUserRepository,
  DalService,
  MessageEntity,
  MessageRepository,
  mongoose,
  type NotificationStepEntity,
} from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, EmailProviderIdEnum, SmsProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import { endOfMonth, startOfMonth } from 'date-fns';
import sinon from 'sinon';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { SendMessageChat } from './send-message-chat.usecase';
import { SendMessageEmail } from './send-message-email.usecase';
import { SendMessageSms } from './send-message-sms.usecase';
import type { SendMessageResult } from './send-message-type.usecase';

const QUOTA_CAP = 3;
const BURST = QUOTA_CAP + 5;
const TEST_MONGO_URL = 'mongodb://127.0.0.1:27017/novu-test';
const OWNER_EMAIL = 'quota-owner@example.com';
const OTHER_RECIPIENT = 'quota-victim@example.com';

type SharedChannel = ChannelTypeEnum.EMAIL | ChannelTypeEnum.SMS | ChannelTypeEnum.CHAT;

type Scope = {
  environmentId: string;
  organizationId: string;
  subscriberId: string;
  templateId: string;
};

type SharedIntegration = {
  _id: string;
  _environmentId: string;
  _organizationId: string;
  providerId: string;
  channel: ChannelTypeEnum;
  credentials: {
    from?: string;
    senderName?: string;
    accountSid?: string;
    token?: string;
    clientId?: string;
    secretKey?: string;
  };
  identifier: string;
  name: string;
  active: boolean;
};

describe('shared Novu provider quota on the worker send path', () => {
  const dal = new DalService();
  const messageRepository = new MessageRepository();
  const userRepository = new CommunityUserRepository();
  const environmentIds: string[] = [];
  let featureFlags: FeatureFlagsService;
  let getNovuProviderCredentials: GetNovuProviderCredentials;
  let userId: string;

  before(async () => {
    configureQuota();
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('Refusing to run shared-provider quota tests without NODE_ENV=test');
    }

    const mongoUrl = process.env.MONGO_URL || TEST_MONGO_URL;
    if (!mongoUrl.includes('novu-test')) {
      throw new Error('Refusing to run shared-provider quota tests against a non-test database');
    }

    if (!areNovuEmailCredentialsSet() || !areNovuSmsCredentialsSet()) {
      throw new Error('Shared Novu provider credentials are not configured for this test');
    }

    if (mongoose.connection.readyState !== 1) {
      await dal.connect(mongoUrl);
    }

    featureFlags = new FeatureFlagsService();
    await featureFlags.initialize();
    getNovuProviderCredentials = new GetNovuProviderCredentials(
      new AnalyticsService(undefined),
      new CalculateLimitNovuIntegration(messageRepository),
      userRepository,
      featureFlags
    );
    const owner = await userRepository.create({ email: OWNER_EMAIL });
    userId = String(owner._id);
  });

  after(async () => {
    for (const environmentId of environmentIds) {
      await messageRepository.delete({ _environmentId: environmentId });
    }

    if (userId) {
      await userRepository.delete({ _id: userId });
    }

    if (dal.isConnected()) {
      await dal.disconnect();
    }
  });

  afterEach(() => {
    sinon.restore();
  });

  it('inserts one email message and pins the shared Novu sender when the cap has room', async () => {
    const scope = createScope();
    const { integrations, selectIntegration } = gatingSelect(scope, ChannelTypeEnum.EMAIL, EmailProviderIdEnum.Novu, 1);
    const email = buildEmail(selectIntegration);
    await email.execute(buildCommand(scope, ChannelTypeEnum.EMAIL, OWNER_EMAIL));

    expect(await countMessages(scope, ChannelTypeEnum.EMAIL)).to.equal(1);
    expect(integrations[0]?.credentials.from).to.equal('no-reply@novu.co');
    expect(integrations[0]?.credentials.senderName).to.equal('Novu');
  });

  it('inserts an email for a recipient other than the account owner when the limit flag is off', async () => {
    const scope = createScope();
    const { integrations, selectIntegration } = gatingSelect(scope, ChannelTypeEnum.EMAIL, EmailProviderIdEnum.Novu, 1);
    const email = buildEmail(selectIntegration);
    await email.execute(buildCommand(scope, ChannelTypeEnum.EMAIL, OTHER_RECIPIENT));

    expect(await countMessages(scope, ChannelTypeEnum.EMAIL)).to.equal(1);
    expect(integrations[0]?.credentials.from).to.equal('no-reply@novu.co');
  });

  it('does not insert more email messages than the monthly cap when sends race', async () => {
    await expectChannelBurstToStayWithinCap(ChannelTypeEnum.EMAIL);
  });

  it('does not insert more SMS messages than the monthly cap when sends race', async () => {
    await expectChannelBurstToStayWithinCap(ChannelTypeEnum.SMS);
  });

  it('does not insert more Novu chat messages than the monthly cap when sends race', async () => {
    await expectChannelBurstToStayWithinCap(ChannelTypeEnum.CHAT);
  });

  async function expectChannelBurstToStayWithinCap(channel: SharedChannel) {
    const scope = createScope();
    const providerId = providerFor(channel);
    const cap = CalculateLimitNovuIntegration.getLimit(channel);
    await seedMessages(scope, channel, cap - 1);
    const remaining = cap - (await countMessages(scope, channel));
    const { integrations, selectIntegration } = gatingSelect(scope, channel, providerId, BURST);
    const errors: unknown[] = [];

    await Promise.all(
      Array.from({ length: BURST }, async () => {
        try {
          if (channel === ChannelTypeEnum.EMAIL) {
            await buildEmail(selectIntegration).execute(buildCommand(scope, channel, OWNER_EMAIL));

            return;
          }

          if (channel === ChannelTypeEnum.SMS) {
            await buildSms(selectIntegration).execute(buildCommand(scope, channel, OWNER_EMAIL));

            return;
          }

          await sendChat(selectIntegration, buildCommand(scope, channel, OWNER_EMAIL));
        } catch (error) {
          if (error instanceof ConflictException) {
            return;
          }

          errors.push(error);
        }
      })
    );

    expect(errors, errors.map(stringifyError).join('\n')).to.deep.equal([]);
    const granted = integrations.filter((integration) => sharedCredentialsAttached(channel, integration));
    expect(granted.length).to.be.at.most(remaining);
    expect(await countMessages(scope, channel)).to.be.at.most(cap);
  }

  function buildEmail(selectIntegration: { execute: () => Promise<{ integration: SharedIntegration }> }) {
    return new SendMessageEmail(
      {} as never,
      {} as never,
      messageRepository,
      {} as never,
      { execute: async () => undefined } as never,
      { execute: async () => undefined } as never,
      selectIntegration as never,
      getNovuProviderCredentials,
      { execute: async () => ({ messageTemplate: undefined }) } as never,
      { get: () => undefined } as ModuleRef,
      featureFlags,
      {} as never,
      { execute: async () => undefined } as never,
      { resolveAgentEmailContext: async () => ({}), resolveAgentEmailContextById: async () => ({}) } as never,
      { findOne: async () => null } as never
    );
  }

  function buildSms(selectIntegration: { execute: () => Promise<{ integration: SharedIntegration }> }) {
    return new SendMessageSms(
      {} as never,
      messageRepository,
      { execute: async () => undefined } as never,
      { execute: async () => 'hello' } as never,
      selectIntegration as never,
      getNovuProviderCredentials,
      { execute: async () => ({ messageTemplate: undefined }) } as never,
      { get: () => undefined } as ModuleRef,
      { execute: async () => undefined } as never
    );
  }

  async function sendChat(
    selectIntegration: { execute: () => Promise<{ integration: SharedIntegration }> },
    command: SendMessageChannelCommand
  ) {
    const chat = new SendMessageChat(
      {} as never,
      messageRepository,
      { execute: async () => 'hello' } as never,
      selectIntegration as never,
      getNovuProviderCredentials,
      { execute: async () => ({ messageTemplate: undefined }) } as never,
      { execute: async () => undefined } as never,
      { get: () => undefined } as ModuleRef,
      { execute: async () => undefined } as never,
      {} as never,
      { findOne: async () => null } as never,
      {} as never,
      featureFlags,
      {} as never
    );
    const gateway = chat as unknown as {
      getAndValidateIntegration(
        current: SendMessageChannelCommand,
        providerId: string
      ): Promise<{ selection?: IntegrationSelectionResult; error?: SendMessageResult }>;
      createMessage(
        current: SendMessageChannelCommand,
        step: NotificationStepEntity,
        content: string,
        providerId: string,
        selection: IntegrationSelectionResult
      ): Promise<MessageEntity>;
    };
    const result = await gateway.getAndValidateIntegration(command, ChatProviderIdEnum.Novu);
    if (result.error || !result.selection) {
      return;
    }

    await gateway.createMessage(command, command.step, 'hello', ChatProviderIdEnum.Novu, result.selection);
    const handler = new ChatFactory().getHandler(result.selection.integration);
    if (!handler) {
      throw new Error('Novu chat handler was not selected');
    }

    await handler.send({ content: 'hello' });
  }

  function createScope(): Scope {
    const scope = {
      environmentId: new mongoose.Types.ObjectId().toString(),
      organizationId: new mongoose.Types.ObjectId().toString(),
      subscriberId: new mongoose.Types.ObjectId().toString(),
      templateId: new mongoose.Types.ObjectId().toString(),
    };
    environmentIds.push(scope.environmentId);

    return scope;
  }

  function buildCommand(scope: Scope, channel: SharedChannel, recipientEmail: string): SendMessageChannelCommand {
    const jobId = new mongoose.Types.ObjectId().toString();
    const notificationId = new mongoose.Types.ObjectId().toString();
    const transactionId = new mongoose.Types.ObjectId().toString();

    return SendMessageChannelCommand.create({
      environmentId: scope.environmentId,
      organizationId: scope.organizationId,
      userId,
      identifier: 'shared-provider-quota',
      payload: {},
      overrides: {},
      transactionId,
      notificationId,
      _templateId: scope.templateId,
      subscriberId: 'quota-subscriber',
      _subscriberId: scope.subscriberId,
      jobId,
      tags: [],
      contextKeys: [],
      compileContext: {
        subscriber: {
          subscriberId: 'quota-subscriber',
          email: recipientEmail,
          phone: '+15555550123',
          locale: 'en',
        },
        payload: {},
      } as never,
      bridgeData: {
        outputs: {
          subject: 'Hello',
          body: channel === ChannelTypeEnum.EMAIL ? '<p>Hello</p>' : 'Hello',
        },
      } as never,
      step: {
        stepId: 'shared-provider-step',
        uuid: 'shared-provider-step',
        template: {
          _id: scope.templateId,
          type: channel,
          subject: 'Hello',
          content: channel === ChannelTypeEnum.EMAIL ? [] : 'Hello',
          contentType: 'editor',
        },
      } as never,
      job: {
        _id: jobId,
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        _subscriberId: scope.subscriberId,
        subscriberId: 'quota-subscriber',
        _notificationId: notificationId,
        _templateId: scope.templateId,
        transactionId,
        identifier: 'shared-provider-quota',
        type: channel,
        _agentId: null,
        step: { stepId: 'shared-provider-step' },
      } as never,
    });
  }

  async function seedMessages(scope: Scope, channel: SharedChannel, count: number) {
    if (count <= 0) {
      return;
    }

    await messageRepository.insertMany(
      Array.from({ length: count }, () => ({
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        _subscriberId: scope.subscriberId,
        _templateId: scope.templateId,
        _notificationId: scope.templateId,
        _messageTemplateId: scope.templateId,
        _jobId: new mongoose.Types.ObjectId().toString(),
        channel,
        providerId: providerFor(channel),
        transactionId: new mongoose.Types.ObjectId().toString(),
        templateIdentifier: 'shared-provider-quota-seed',
      })),
      true
    );
  }

  async function countMessages(scope: Scope, channel: SharedChannel): Promise<number> {
    return messageRepository.count({
      channel,
      _environmentId: scope.environmentId,
      providerId: providerFor(channel),
      createdAt: {
        $gte: startOfMonth(new Date()),
        $lte: endOfMonth(new Date()),
      },
    });
  }
});

function gatingSelect(scope: Scope, channel: SharedChannel, providerId: string, burst: number) {
  let entered = 0;
  let release: () => void = () => undefined;
  const open = new Promise<void>((resolve, reject) => {
    release = resolve;
    setTimeout(() => reject(new Error('shared provider quota gate timed out')), 5000);
  });
  const integrations: SharedIntegration[] = [];

  return {
    integrations,
    selectIntegration: {
      execute: async () => {
        entered += 1;
        if (entered === burst) {
          release();
        }
        await open;
        const integration: SharedIntegration = {
          _id: new mongoose.Types.ObjectId().toString(),
          _environmentId: scope.environmentId,
          _organizationId: scope.organizationId,
          providerId,
          channel,
          credentials: {},
          identifier: 'novu-shared',
          name: 'Novu',
          active: true,
        };
        integrations.push(integration);

        return { integration };
      },
    },
  };
}

function sharedCredentialsAttached(channel: SharedChannel, integration: SharedIntegration): boolean {
  if (channel === ChannelTypeEnum.EMAIL) {
    return integration.credentials.from === 'no-reply@novu.co' && integration.credentials.senderName === 'Novu';
  }

  if (channel === ChannelTypeEnum.SMS) {
    return (
      typeof integration.credentials.accountSid === 'string' &&
      integration.credentials.accountSid.length > 0 &&
      typeof integration.credentials.token === 'string' &&
      integration.credentials.token.length > 0
    );
  }

  return (
    typeof integration.credentials.clientId === 'string' &&
    integration.credentials.clientId.length > 0 &&
    typeof integration.credentials.secretKey === 'string' &&
    integration.credentials.secretKey.length > 0
  );
}

function providerFor(channel: SharedChannel): string {
  switch (channel) {
    case ChannelTypeEnum.EMAIL:
      return EmailProviderIdEnum.Novu;
    case ChannelTypeEnum.SMS:
      return SmsProviderIdEnum.Novu;
    case ChannelTypeEnum.CHAT:
      return ChatProviderIdEnum.Novu;
    default: {
      const unhandled: never = channel;
      throw new Error(`Unsupported shared provider channel ${String(unhandled)}`);
    }
  }
}

function stringifyError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function configureQuota(): void {
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URL = process.env.MONGO_URL?.includes('novu-test') ? process.env.MONGO_URL : TEST_MONGO_URL;
  process.env.MAX_NOVU_INTEGRATION_MAIL_REQUESTS = String(QUOTA_CAP);
  process.env.MAX_NOVU_INTEGRATION_SMS_REQUESTS = String(QUOTA_CAP);
  process.env.MAX_NOVU_INTEGRATION_CHAT_REQUESTS = String(QUOTA_CAP);
  process.env.STORE_NOTIFICATION_CONTENT = 'false';
  process.env.NOVU_EMAIL_INTEGRATION_API_KEY = process.env.NOVU_EMAIL_INTEGRATION_API_KEY || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID = process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_TOKEN = process.env.NOVU_SMS_INTEGRATION_TOKEN || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_SENDER = process.env.NOVU_SMS_INTEGRATION_SENDER || 'placeholder';
  process.env.NOVU_SLACK_INTEGRATION_CLIENT_ID = process.env.NOVU_SLACK_INTEGRATION_CLIENT_ID || 'placeholder';
  process.env.NOVU_SLACK_INTEGRATION_CLIENT_SECRET = process.env.NOVU_SLACK_INTEGRATION_CLIENT_SECRET || 'placeholder';
  delete process.env.IS_TEST_PROVIDER_LIMITS_ENABLED;
  delete process.env.LAUNCH_DARKLY_SDK_KEY;
  delete process.env.FEATURE_FLAG_OVERRIDES;
  CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_MAIL_REQUESTS = QUOTA_CAP;
  CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_SMS_REQUESTS = QUOTA_CAP;
  CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_CHAT_REQUESTS = QUOTA_CAP;
}
