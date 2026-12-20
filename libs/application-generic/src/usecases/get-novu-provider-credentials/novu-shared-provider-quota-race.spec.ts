import { ConflictException, ForbiddenException } from '@nestjs/common';
import { CommunityUserRepository, DalService, MessageRepository, mongoose } from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, EmailProviderIdEnum, SmsProviderIdEnum } from '@novu/shared';
import { endOfMonth, startOfMonth } from 'date-fns';
import { AnalyticsService, FeatureFlagsService } from '../../services';
import { areNovuEmailCredentialsSet, areNovuSmsCredentialsSet } from '../../utils/novu-integrations';
import { CalculateLimitNovuIntegration } from '../calculate-limit-novu-integration';
import { GetNovuProviderCredentials } from './get-novu-provider-credentials.usecase';

const QUOTA_CAP = 3;
const BURST = QUOTA_CAP + 5;
const TEST_MONGO_URL = 'mongodb://127.0.0.1:27017/novu-test';
const OWNER_EMAIL = 'quota-owner@example.com';
const OTHER_RECIPIENT = 'quota-victim@example.com';

vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URL = process.env.MONGO_URL?.includes('novu-test')
    ? process.env.MONGO_URL
    : 'mongodb://127.0.0.1:27017/novu-test';
  process.env.MAX_NOVU_INTEGRATION_MAIL_REQUESTS = '3';
  process.env.MAX_NOVU_INTEGRATION_SMS_REQUESTS = '3';
  process.env.MAX_NOVU_INTEGRATION_CHAT_REQUESTS = '3';
  process.env.NOVU_EMAIL_INTEGRATION_API_KEY = process.env.NOVU_EMAIL_INTEGRATION_API_KEY || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID = process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_TOKEN = process.env.NOVU_SMS_INTEGRATION_TOKEN || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_SENDER = process.env.NOVU_SMS_INTEGRATION_SENDER || 'placeholder';
  process.env.NOVU_SLACK_INTEGRATION_CLIENT_ID = process.env.NOVU_SLACK_INTEGRATION_CLIENT_ID || 'placeholder';
  process.env.NOVU_SLACK_INTEGRATION_CLIENT_SECRET = process.env.NOVU_SLACK_INTEGRATION_CLIENT_SECRET || 'placeholder';
  delete process.env.IS_TEST_PROVIDER_LIMITS_ENABLED;
  delete process.env.LAUNCH_DARKLY_SDK_KEY;
  delete process.env.FEATURE_FLAG_OVERRIDES;
});

type SharedChannel = ChannelTypeEnum.EMAIL | ChannelTypeEnum.SMS | ChannelTypeEnum.CHAT;

type AttemptResult = {
  status: 'sent' | 'blocked';
  from?: string;
  senderName?: string;
};

describe('shared Novu provider monthly quota', () => {
  const dal = new DalService();
  const messageRepository = new MessageRepository();
  const userRepository = new CommunityUserRepository();
  const environmentIds: string[] = [];
  let credentials: GetNovuProviderCredentials;
  let userId: string;

  beforeAll(async () => {
    configureSharedProviderQuotaForTest();
    CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_MAIL_REQUESTS = QUOTA_CAP;
    CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_SMS_REQUESTS = QUOTA_CAP;
    CalculateLimitNovuIntegration.MAX_NOVU_INTEGRATION_CHAT_REQUESTS = QUOTA_CAP;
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

    const featureFlags = new FeatureFlagsService();
    await featureFlags.initialize();
    credentials = new GetNovuProviderCredentials(
      new AnalyticsService(undefined),
      new CalculateLimitNovuIntegration(messageRepository),
      userRepository,
      featureFlags
    );

    const owner = await userRepository.create({
      email: OWNER_EMAIL,
    });
    userId = String(owner._id);
  });

  afterAll(async () => {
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

  it('gives one under-cap email send the shared Novu sender', async () => {
    const scope = createScope();
    const result = await sendLikeTheWorker(scope, ChannelTypeEnum.EMAIL, OWNER_EMAIL);

    expect(result.status).toBe('sent');
    expect(result.from).toBe('no-reply@novu.co');
    expect(result.senderName).toBe('Novu');
    expect(await countMonthlyMessages(scope, ChannelTypeEnum.EMAIL)).toBe(1);
  });

  it('still returns shared email credentials for a recipient other than the account owner when the limit flag is off', async () => {
    const scope = createScope();
    const result = await sendLikeTheWorker(scope, ChannelTypeEnum.EMAIL, OTHER_RECIPIENT);

    expect(result.status).toBe('sent');
    expect(result.from).toBe('no-reply@novu.co');
  });

  it('refuses another shared email send once the counted monthly messages have reached the cap', async () => {
    const scope = createScope();
    await seedMonthlyMessages(scope, ChannelTypeEnum.EMAIL, QUOTA_CAP);
    const result = await sendLikeTheWorker(scope, ChannelTypeEnum.EMAIL, OWNER_EMAIL);

    expect(result.status).toBe('blocked');
    expect(await countMonthlyMessages(scope, ChannelTypeEnum.EMAIL)).toBe(QUOTA_CAP);
  });

  it('does not hand out shared email credentials for more concurrent sends than the monthly cap', async () => {
    await expectConcurrentSendsToStayWithinCap(ChannelTypeEnum.EMAIL, OWNER_EMAIL);
  });

  it('does not hand out shared SMS credentials for more concurrent sends than the monthly cap', async () => {
    await expectConcurrentSendsToStayWithinCap(ChannelTypeEnum.SMS, undefined);
  });

  it('does not hand out shared chat credentials for more concurrent sends than the monthly cap', async () => {
    await expectConcurrentSendsToStayWithinCap(ChannelTypeEnum.CHAT, undefined);
  });

  async function expectConcurrentSendsToStayWithinCap(channel: SharedChannel, recipientEmail: string | undefined) {
    const scope = createScope();
    const cap = CalculateLimitNovuIntegration.getLimit(channel);
    await seedMonthlyMessages(scope, channel, cap - 1);
    const remaining = cap - (await countMonthlyMessages(scope, channel));
    let entered = 0;
    let releaseGate: () => void = () => undefined;
    const open = new Promise<void>((resolve, reject) => {
      releaseGate = resolve;
      setTimeout(() => reject(new Error('shared provider quota gate timed out')), 5000);
    });
    const results = await Promise.all(
      Array.from({ length: BURST }, async () => {
        entered += 1;
        if (entered === BURST) {
          releaseGate();
        }
        await open;

        return sendLikeTheWorker(scope, channel, recipientEmail);
      })
    );
    const sent = results.filter((result) => result.status === 'sent');

    for (const result of sent) {
      expect(result.status).toBe('sent');
      if (channel === ChannelTypeEnum.EMAIL) {
        expect(result.from).toBe('no-reply@novu.co');
        expect(result.senderName).toBe('Novu');
      }
    }

    expect(sent.length).toBeLessThanOrEqual(remaining);
    expect(await countMonthlyMessages(scope, channel)).toBeLessThanOrEqual(cap);
  }

  function createScope() {
    const scope = {
      environmentId: new mongoose.Types.ObjectId().toString(),
      organizationId: new mongoose.Types.ObjectId().toString(),
      subscriberId: new mongoose.Types.ObjectId().toString(),
      templateId: new mongoose.Types.ObjectId().toString(),
    };
    environmentIds.push(scope.environmentId);

    return scope;
  }

  async function sendLikeTheWorker(
    scope: ReturnType<typeof createScope>,
    channel: SharedChannel,
    recipientEmail: string | undefined
  ): Promise<AttemptResult> {
    const providerId = providerFor(channel);

    try {
      const sharedCredentials = await credentials.execute({
        channelType: channel,
        providerId,
        environmentId: scope.environmentId,
        organizationId: scope.organizationId,
        userId,
        recipientEmail,
      });

      await messageRepository.create({
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        _subscriberId: scope.subscriberId,
        _templateId: scope.templateId,
        _notificationId: scope.templateId,
        _messageTemplateId: scope.templateId,
        _jobId: new mongoose.Types.ObjectId().toString(),
        channel,
        providerId,
        transactionId: new mongoose.Types.ObjectId().toString(),
        templateIdentifier: 'shared-provider-quota',
        email: channel === ChannelTypeEnum.EMAIL ? recipientEmail : undefined,
      });

      return {
        status: 'sent',
        from: typeof sharedCredentials.from === 'string' ? sharedCredentials.from : undefined,
        senderName: typeof sharedCredentials.senderName === 'string' ? sharedCredentials.senderName : undefined,
      };
    } catch (error) {
      if (error instanceof ConflictException || error instanceof ForbiddenException) {
        return { status: 'blocked' };
      }

      throw error;
    }
  }

  async function seedMonthlyMessages(scope: ReturnType<typeof createScope>, channel: SharedChannel, count: number) {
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

  async function countMonthlyMessages(scope: ReturnType<typeof createScope>, channel: SharedChannel): Promise<number> {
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

function configureSharedProviderQuotaForTest(): void {
  process.env.NODE_ENV = 'test';
  process.env.MONGO_URL = process.env.MONGO_URL?.includes('novu-test') ? process.env.MONGO_URL : TEST_MONGO_URL;
  process.env.MAX_NOVU_INTEGRATION_MAIL_REQUESTS = String(QUOTA_CAP);
  process.env.MAX_NOVU_INTEGRATION_SMS_REQUESTS = String(QUOTA_CAP);
  process.env.MAX_NOVU_INTEGRATION_CHAT_REQUESTS = String(QUOTA_CAP);
  process.env.NOVU_EMAIL_INTEGRATION_API_KEY = process.env.NOVU_EMAIL_INTEGRATION_API_KEY || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID = process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_TOKEN = process.env.NOVU_SMS_INTEGRATION_TOKEN || 'placeholder';
  process.env.NOVU_SMS_INTEGRATION_SENDER = process.env.NOVU_SMS_INTEGRATION_SENDER || 'placeholder';
  process.env.NOVU_SLACK_INTEGRATION_CLIENT_ID = process.env.NOVU_SLACK_INTEGRATION_CLIENT_ID || 'placeholder';
  process.env.NOVU_SLACK_INTEGRATION_CLIENT_SECRET = process.env.NOVU_SLACK_INTEGRATION_CLIENT_SECRET || 'placeholder';
  delete process.env.IS_TEST_PROVIDER_LIMITS_ENABLED;
  delete process.env.LAUNCH_DARKLY_SDK_KEY;
  delete process.env.FEATURE_FLAG_OVERRIDES;
}
