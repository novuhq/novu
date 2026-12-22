import { Logger } from '@nestjs/common';
import { DetailEnum, PushFactory } from '@novu/application-generic';
import {
  ChannelTypeEnum,
  FILTERED_VALUE,
  INTEGRATION_OVERRIDES_OUTPUT_KEY,
  PushProviderIdEnum,
  TriggerOverrides,
  WebhookEventEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SendMessageChannelCommand } from './send-message-channel.command';
import {
  isSubscriberError,
  maskDeviceToken,
  SendMessagePush,
  SUBSCRIBER_ERROR_PATTERNS,
  serializePushProviderError,
} from './send-message-push.usecase';
import { SendMessageStatus } from './send-message-type.usecase';

describe('maskDeviceToken', () => {
  it('masks every occurrence of the device token in a provider error message', () => {
    const token = 'ExponentPushToken[abc123]';

    expect(maskDeviceToken(`"${token}" is not a registered push notification recipient (${token})`, token)).to.equal(
      '"[device token]" is not a registered push notification recipient ([device token])'
    );
  });

  it('leaves the message as it is without a device token', () => {
    expect(maskDeviceToken('Unexpected Expo status', undefined)).to.equal('Unexpected Expo status');
  });
});

describe('isSubscriberError', () => {
  for (const pattern of SUBSCRIBER_ERROR_PATTERNS) {
    it(`should return true for error containing "${pattern}"`, () => {
      expect(isSubscriberError(`Sending message failed due to "${pattern}"`)).to.be.true;
    });
  }

  it('should return true when the pattern appears anywhere in the message', () => {
    expect(isSubscriberError('firebase: NotRegistered - token expired')).to.be.true;
  });

  it('should return false for generic provider errors', () => {
    expect(isSubscriberError('Internal server error')).to.be.false;
    expect(isSubscriberError('Connection timeout')).to.be.false;
    expect(isSubscriberError('Rate limit exceeded')).to.be.false;
  });

  it('should return false for empty string', () => {
    expect(isSubscriberError('')).to.be.false;
  });
});

describe('serializePushProviderError', () => {
  it('does not throw when the error object has circular references (e.g. Axios-style)', () => {
    const circular: Record<string, unknown> = { message: 'request failed' };
    circular.self = circular;

    const serialized = serializePushProviderError(circular);
    const parsed = JSON.parse(serialized) as { message?: string; self?: string };

    expect(parsed.message).to.equal('request failed');
    expect(parsed.self).to.equal('[Circular]');
  });

  it('falls back to message and name for plain Error (JSON.stringify yields empty object)', () => {
    const serialized = serializePushProviderError(new Error('boom'));
    const parsed = JSON.parse(serialized) as { message: string; name: string };

    expect(parsed.message).to.equal('boom');
    expect(parsed.name).to.equal('Error');
  });

  it('keeps message and name next to own fields such as code', () => {
    const error = Object.assign(new Error('Sending message failed due to "Device unregistered."'), {
      code: 'messaging/registration-token-not-registered',
    });

    expect(JSON.parse(serializePushProviderError(error))).to.deep.equal({
      name: 'Error',
      message: 'Sending message failed due to "Device unregistered."',
      code: 'messaging/registration-token-not-registered',
    });
  });

  it("prefers an error's own toJSON output (e.g. AxiosError)", () => {
    class ToJsonError extends Error {
      toJSON() {
        return { message: 'from toJSON', status: 502 };
      }
    }

    expect(JSON.parse(serializePushProviderError(new ToJsonError('raw')))).to.deep.equal({
      name: 'Error',
      message: 'from toJSON',
      status: 502,
    });
  });
});

describe('SendMessagePush - provider content overrides', () => {
  const fcmIntegration = {
    _id: '507f1f77bcf86cd799439011',
    identifier: 'fcm-main',
    providerId: PushProviderIdEnum.FCM,
    channel: ChannelTypeEnum.PUSH,
    credentials: {},
  };

  const persistedFcmOverride = {
    data: { orderId: 'persisted-order' },
    android: { priority: 'normal' },
  };

  const fcmChannelWithTokens = {
    _integrationId: fcmIntegration._id,
    providerId: PushProviderIdEnum.FCM,
    credentials: { deviceTokens: ['device-token-1'] },
  };

  const fcmChannelWithEmptyTokens = {
    _integrationId: fcmIntegration._id,
    providerId: PushProviderIdEnum.FCM,
    credentials: { deviceTokens: [] as string[] },
  };

  afterEach(() => {
    sinon.restore();
  });

  function buildMessageRepository() {
    return {
      create: sinon.stub().resolves({ _id: 'message_1' }),
      update: sinon.stub().resolves(undefined),
    };
  }

  function buildUsecase(
    messageRepository = buildMessageRepository(),
    selectIntegrationExecute = sinon.stub().resolves({ integration: fcmIntegration }),
    sendWebhookExecute = sinon.stub().resolves(undefined),
    createExecutionDetails = { execute: sinon.stub().resolves(undefined) }
  ) {
    const usecase = new SendMessagePush(
      {} as never, // subscriberRepository
      messageRepository as never,
      createExecutionDetails as never,
      {} as never, // compileTemplate
      { execute: selectIntegrationExecute } as never, // selectIntegration
      {} as never, // getNovuProviderCredentials
      { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never, // selectVariant
      {
        get: () => ({
          getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
        }),
      } as never,
      { execute: sendWebhookExecute } as never, // sendWebhookMessage
      {} as never, // invalidateCache
      { getFlag: sinon.stub().resolves(false) } as never // featureFlagsService
    );

    return usecase;
  }

  function buildCommand(
    options: {
      providerOverrides?: Record<string, unknown>;
      overrides?: TriggerOverrides;
      channels?: Array<{
        _integrationId: string;
        providerId: PushProviderIdEnum;
        credentials: { deviceTokens?: string[] };
      }>;
    } = {}
  ) {
    const { providerOverrides, overrides = {}, channels = [fcmChannelWithTokens] } = options;

    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload: {},
      overrides: overrides as never,
      transactionId: 'txn_1',
      notificationId: 'notif_1',
      _templateId: 'tpl_1',
      subscriberId: 'sub_1',
      _subscriberId: '_sub_1',
      jobId: 'job_1',
      tags: [],
      contextKeys: [],
      compileContext: {
        subscriber: {
          subscriberId: 'sub_1',
          locale: 'en',
          channels,
        },
      } as never,
      bridgeData: {
        outputs: { subject: 'push title', body: 'push body' },
        ...(providerOverrides && { providers: { [PushProviderIdEnum.FCM]: providerOverrides } }),
      } as never,
      step: {
        stepId: 'step_1',
        template: {
          _id: 'mt_1',
          type: ChannelTypeEnum.PUSH,
          content: 'push body',
          title: 'push title',
        },
      } as never,
      job: {
        _id: 'job_1',
        _environmentId: 'env_1',
        _organizationId: 'org_1',
        _subscriberId: '_sub_1',
        subscriberId: 'sub_1',
        _notificationId: 'notif_1',
        _templateId: 'tpl_1',
        transactionId: 'txn_1',
        identifier: 'wf-identifier',
        type: ChannelTypeEnum.PUSH,
        step: { stepId: 'step_1' },
        tenant: undefined,
      } as never,
    });
  }

  it('sends to every subscriber FCM channel when multiple integrations share the provider', async () => {
    const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
    sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

    const secondFcmChannel = {
      _integrationId: '507f1f77bcf86cd799439022',
      providerId: PushProviderIdEnum.FCM,
      credentials: { deviceTokens: ['device-token-2'] },
    };

    const result = await buildUsecase().execute(
      buildCommand({
        channels: [fcmChannelWithTokens, secondFcmChannel],
        providerOverrides: persistedFcmOverride,
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledTwice(sendStub);
    expect(sendStub.firstCall.args[0].target).to.deep.equal(['device-token-1']);
    expect(sendStub.secondCall.args[0].target).to.deep.equal(['device-token-2']);
  });

  it('records FCM on the sent trace when the job snapshot is another push provider', async () => {
    sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sinon.stub().resolves({ id: 'fcm_1' }) } as never);
    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };
    const command = buildCommand();
    command.job.providerId = PushProviderIdEnum.APNS;

    const result = await buildUsecase(undefined, undefined, undefined, createExecutionDetails).execute(command);

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const sentTrace = createExecutionDetails.execute
      .getCalls()
      .map((call) => call.args[0])
      .find((detail) => detail.detail === DetailEnum.MESSAGE_SENT);

    expect(sentTrace?.providerId).to.equal(PushProviderIdEnum.FCM);
  });

  it('delivers persisted FCM bridge provider overrides as bridgeProviderData', async () => {
    const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
    sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

    const result = await buildUsecase().execute(buildCommand({ providerOverrides: persistedFcmOverride }));

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    sinon.assert.calledOnce(sendStub);
    expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal(persistedFcmOverride);
  });

  it('logs a failed send without the device token the provider wrote into its error', async () => {
    sinon
      .stub(PushFactory.prototype, 'getHandler')
      .returns({ send: sinon.stub().rejects(new Error('device-token-1 failed for reason: BadDeviceToken')) } as never);
    const loggerStubs = (['log', 'debug', 'error'] as const).map((method) => sinon.stub(Logger, method));
    const messageRepository = { ...buildMessageRepository(), updateMessageStatus: sinon.stub().resolves(undefined) };

    await buildUsecase(messageRepository).execute(buildCommand());

    const logged = loggerStubs.flatMap((stub) => stub.getCalls().map((call) => JSON.stringify(call.args))).join('\n');
    expect(logged).to.contain('[device token] failed for reason: BadDeviceToken');
    expect(logged).not.to.contain('device-token-1');
  });

  it("stores the message's payload and overrides filtered and sends the real values", async () => {
    const loginLink = 'https://novu.co/login?token=abc';
    const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
    sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);
    const messageRepository = buildMessageRepository();
    const command = buildCommand({
      overrides: { [PushProviderIdEnum.FCM]: { data: { loginLink } } } as TriggerOverrides,
    });
    command.payload = { loginLink, name: 'Ada' };
    command.job.sensitiveFields = ['loginLink'];

    await buildUsecase(messageRepository).execute(command);

    const stored = messageRepository.create.firstCall.args[0];
    expect(stored.payload).to.deep.equal({ loginLink: FILTERED_VALUE, name: 'Ada' });
    expect(stored.overrides).to.deep.equal({ data: { loginLink: FILTERED_VALUE } });
    expect(sendStub.firstCall.args[0].overrides).to.deep.equal({ data: { loginLink } });
    expect(sendStub.firstCall.args[0].payload).to.include({ loginLink });
  });

  it('lets a step-scoped trigger override win over the persisted FCM bridge override', async () => {
    const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
    sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);
    const triggerFcmOverride = {
      data: { orderId: 'trigger-order' },
      android: { priority: 'high' },
    };

    const result = await buildUsecase().execute(
      buildCommand({
        providerOverrides: persistedFcmOverride,
        overrides: {
          steps: { step_1: { providers: { [PushProviderIdEnum.FCM]: triggerFcmOverride } } },
        } as unknown as TriggerOverrides,
      })
    );

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal(triggerFcmOverride);
  });

  describe('token-less FCM routing overrides', () => {
    it('sends when bridge content override has topic and subscriber has no FCM channel', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [],
          providerOverrides: { topic: 'orders' },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'orders' });
    });

    it('sends when subscriber FCM channel has empty deviceTokens and bridge has topic', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithEmptyTokens],
          providerOverrides: { topic: 'orders' },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'orders' });
    });

    it('sends when bridge content override has condition and subscriber has no FCM channel', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [],
          providerOverrides: { condition: "'stock' in topics" },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({
        condition: "'stock' in topics",
      });
    });

    it('sends when subscriber FCM channel has empty deviceTokens and bridge has token', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithEmptyTokens],
          providerOverrides: { token: 'routing-token-1' },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ token: 'routing-token-1' });
    });

    it('skips when subscriber FCM channel has empty deviceTokens and no routing override', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithEmptyTokens],
          providerOverrides: persistedFcmOverride,
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SKIPPED);
      sinon.assert.notCalled(sendStub);
    });

    it('does not duplicate sends when an empty-token FCM channel precedes a populated one', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const emptyFirst = {
        _integrationId: '507f1f77bcf86cd799439033',
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: [] as string[] },
      };

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [emptyFirst, fcmChannelWithTokens],
          providerOverrides: { tokens: ['routing-token-1'] },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      // The override tokens are the destination, so the stored token is never addressed.
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ tokens: ['routing-token-1'] });
    });

    it('sends once per channel when tokens override the destination of a multi-token subscriber', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);
      const messageRepository = buildMessageRepository();

      const result = await buildUsecase(messageRepository).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, credentials: { deviceTokens: ['d1', 'd2'] } }],
          providerOverrides: { tokens: ['override-token-1'] },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ tokens: ['override-token-1'] });
      // The stored tokens were never addressed, so only the override destination is recorded.
      expect(messageRepository.create.firstCall.args[0].deviceTokens).to.deep.equal(['override-token-1']);
    });

    it('sends once per channel when token overrides the destination of a multi-token subscriber', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);
      const messageRepository = buildMessageRepository();

      const result = await buildUsecase(messageRepository).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, credentials: { deviceTokens: ['d1', 'd2'] } }],
          providerOverrides: { token: 'override-token-1' },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ token: 'override-token-1' });
      // The provider reads `token` from the overrides, so no device token is recorded.
      expect(messageRepository.create.firstCall.args[0].deviceTokens).to.deep.equal([]);
    });

    it('keeps one send per integration when tokens override the destination', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const secondFcmChannel = {
        _integrationId: '507f1f77bcf86cd799439022',
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: ['device-token-2', 'device-token-3'] },
      };

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithTokens, secondFcmChannel],
          providerOverrides: { tokens: ['override-token-1'] },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      // Two integrations, not three stored device tokens.
      sinon.assert.calledTwice(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.secondCall.args[0].target).to.deep.equal(['']);
    });

    it('collapses the subscriber fan-out to a single broadcast when the override has topic', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const emptyFirst = {
        _integrationId: '507f1f77bcf86cd799439033',
        providerId: PushProviderIdEnum.FCM,
        credentials: { deviceTokens: [] as string[] },
      };

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [emptyFirst, fcmChannelWithTokens],
          providerOverrides: { topic: 'orders' },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      // One topic broadcast, not one send per subscriber device token.
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'orders' });
    });

    it('sends when topic is set in _passthrough.body and subscriber has no FCM channel', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const passthroughTopicOverride = { _passthrough: { body: { topic: 'orders' } } };

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [],
          providerOverrides: passthroughTopicOverride,
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal(passthroughTopicOverride);
    });

    it('collapses the subscriber fan-out when topic is set in _passthrough.body', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithTokens],
          providerOverrides: { _passthrough: { body: { topic: 'orders' } } },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
    });

    it('lets a _passthrough.body topic claim the routing group over a schematized tokens override', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [],
          providerOverrides: {
            tokens: ['override-token-1'],
            _passthrough: { body: { topic: 'orders' } },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      // Broadcast, so no per-token fan-out from the evicted `tokens`.
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
    });

    it('skips when the only routing key in _passthrough.body is unusable', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithEmptyTokens],
          providerOverrides: { _passthrough: { body: { topic: '' } } },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SKIPPED);
      sinon.assert.notCalled(sendStub);
    });
  });

  describe('integration-scoped FCM routing overrides', () => {
    it('sends once (not once per device token) when an integration override sets a topic on a multi-token subscriber', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);
      const messageRepository = buildMessageRepository();

      const result = await buildUsecase(messageRepository).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, credentials: { deviceTokens: ['d1', 'd2'] } }],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { topic: 'updates' },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'updates' });
      expect(messageRepository.create.firstCall.args[0].deviceTokens).to.equal(undefined);
    });

    it('sends once when an integration override sets tokens on a multi-token subscriber', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);
      const messageRepository = buildMessageRepository();

      const result = await buildUsecase(messageRepository).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, credentials: { deviceTokens: ['d1', 'd2'] } }],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { tokens: ['override-tok-1'] },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ tokens: ['override-tok-1'] });
      expect(messageRepository.create.firstCall.args[0].deviceTokens).to.deep.equal(['override-tok-1']);
    });

    it('sends instead of skipping when subscriber has no push channels and integration override sets topic', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { topic: 'updates' },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'updates' });
    });

    it('sends when subscriber has no push channels and integration override sets topic in _passthrough.body', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { _passthrough: { body: { topic: 'updates' } } },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
    });

    it('sends instead of skipping when subscriber FCM channel has empty deviceTokens and integration override sets topic', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithEmptyTokens],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { topic: 'updates' },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'updates' });
    });

    it('skips when subscriber has no device tokens and integration override targets a different integration identifier', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [fcmChannelWithEmptyTokens],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              'fcm-other-integration': { topic: 'updates' },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SKIPPED);
      sinon.assert.notCalled(sendStub);
    });

    it('isolates a topic integration override to its matching integration when subscriber has multiple FCM integrations', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const alertsIntegration = {
        _id: '507f1f77bcf86cd799439022',
        identifier: 'fcm-alerts',
        providerId: PushProviderIdEnum.FCM,
        channel: ChannelTypeEnum.PUSH,
        credentials: {},
      };

      const selectIntegrationExecute = sinon.stub();
      selectIntegrationExecute
        .withArgs(sinon.match({ id: fcmIntegration._id }))
        .resolves({ integration: fcmIntegration });
      selectIntegrationExecute
        .withArgs(sinon.match({ id: alertsIntegration._id }))
        .resolves({ integration: alertsIntegration });

      const usecase = new SendMessagePush(
        {} as never,
        buildMessageRepository() as never,
        { execute: sinon.stub().resolves(undefined) } as never,
        {} as never,
        { execute: selectIntegrationExecute } as never,
        {} as never,
        { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
        {
          get: () => ({
            getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
          }),
        } as never,
        { execute: sinon.stub().resolves(undefined) } as never,
        {} as never,
        { getFlag: sinon.stub().resolves(false) } as never
      );

      const result = await usecase.execute(
        buildCommand({
          channels: [
            {
              _integrationId: fcmIntegration._id,
              providerId: PushProviderIdEnum.FCM,
              credentials: { deviceTokens: ['d1', 'd2'] },
            },
            {
              _integrationId: alertsIntegration._id,
              providerId: PushProviderIdEnum.FCM,
              credentials: { deviceTokens: ['d3', 'd4'] },
            },
          ],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [alertsIntegration.identifier]: { topic: 'alerts' },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      // fcm-main fans out to its 2 stored tokens; fcm-alerts sends 1 topic broadcast.
      sinon.assert.callCount(sendStub, 3);
      expect(sendStub.getCall(0).args[0].target).to.deep.equal(['d1']);
      expect(sendStub.getCall(0).args[0].bridgeProviderData).to.deep.equal({});
      expect(sendStub.getCall(1).args[0].target).to.deep.equal(['d2']);
      expect(sendStub.getCall(1).args[0].bridgeProviderData).to.deep.equal({});
      expect(sendStub.getCall(2).args[0].target).to.deep.equal(['']);
      expect(sendStub.getCall(2).args[0].bridgeProviderData).to.deep.equal({ topic: 'alerts' });
    });

    it('lets an integration tokens override evict a provider-level topic broadcast override', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);
      const messageRepository = buildMessageRepository();

      const result = await buildUsecase(messageRepository).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, credentials: { deviceTokens: ['d1', 'd2'] } }],
          providerOverrides: {
            topic: 'all-users',
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { tokens: ['vip-token-1'] },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ tokens: ['vip-token-1'] });
      expect(messageRepository.create.firstCall.args[0].deviceTokens).to.deep.equal(['vip-token-1']);
    });

    it('applies an integration override only through the integration selection picks, never by identifier lookup', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const alertsIntegration = {
        _id: '507f1f77bcf86cd799439022',
        identifier: 'fcm-alerts',
        providerId: PushProviderIdEnum.FCM,
        channel: ChannelTypeEnum.PUSH,
        credentials: {},
      };

      const selectIntegrationExecute = sinon.stub().resolves({ integration: alertsIntegration });

      const usecase = new SendMessagePush(
        {} as never,
        buildMessageRepository() as never,
        { execute: sinon.stub().resolves(undefined) } as never,
        {} as never,
        { execute: selectIntegrationExecute } as never,
        {} as never,
        { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
        {
          get: () => ({
            getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
          }),
        } as never,
        { execute: sinon.stub().resolves(undefined) } as never,
        {} as never,
        { getFlag: sinon.stub().resolves(false) } as never
      );

      const result = await usecase.execute(
        buildCommand({
          channels: [],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [alertsIntegration.identifier]: { topic: 'alerts' },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      sinon.assert.neverCalledWithMatch(selectIntegrationExecute, { identifier: sinon.match.string });
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'alerts' });
    });

    it('falls back to the selected integration when the subscriber channel has no tokens and no destination', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      const getHandlerStub = sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const alertsIntegration = { ...fcmIntegration, _id: '507f1f77bcf86cd799439022', identifier: 'fcm-alerts' };
      const selectIntegrationExecute = sinon.stub().resolves({ integration: alertsIntegration });
      selectIntegrationExecute
        .withArgs(sinon.match({ id: fcmIntegration._id }))
        .resolves({ integration: fcmIntegration });

      const result = await buildUsecase(undefined, selectIntegrationExecute).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, credentials: { deviceTokens: [] } }],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: { [alertsIntegration.identifier]: { topic: 'alerts' } },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(getHandlerStub.firstCall.args[0]).to.include({ _id: alertsIntegration._id });
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'alerts' });
    });

    it('does not add a send for an integration override when the subscriber already has a usable channel', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const result = await buildUsecase().execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, credentials: { deviceTokens: ['d1'] } }],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: { 'fcm-alerts': { topic: 'alerts' } },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].target).to.deep.equal(['d1']);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({});
    });

    it('sends once per integration when two integrations configure explicit integration-scoped topic overrides with the same topic', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const androidIntegration = {
        _id: '507f1f77bcf86cd799439022',
        identifier: 'fcm-android',
        providerId: PushProviderIdEnum.FCM,
        channel: ChannelTypeEnum.PUSH,
        credentials: {},
      };

      const selectIntegrationExecute = sinon.stub();
      selectIntegrationExecute
        .withArgs(sinon.match({ id: fcmIntegration._id }))
        .resolves({ integration: fcmIntegration });
      selectIntegrationExecute
        .withArgs(sinon.match({ id: androidIntegration._id }))
        .resolves({ integration: androidIntegration });

      const usecase = new SendMessagePush(
        {} as never,
        buildMessageRepository() as never,
        { execute: sinon.stub().resolves(undefined) } as never,
        {} as never,
        { execute: selectIntegrationExecute } as never,
        {} as never,
        { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
        {
          get: () => ({
            getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
          }),
        } as never,
        { execute: sinon.stub().resolves(undefined) } as never,
        {} as never,
        { getFlag: sinon.stub().resolves(false) } as never
      );

      const result = await usecase.execute(
        buildCommand({
          channels: [
            {
              _integrationId: fcmIntegration._id,
              providerId: PushProviderIdEnum.FCM,
              credentials: { deviceTokens: ['d1'] },
            },
            {
              _integrationId: androidIntegration._id,
              providerId: PushProviderIdEnum.FCM,
              credentials: { deviceTokens: ['d2'] },
            },
          ],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { topic: 'breaking-news' },
              [androidIntegration.identifier]: { topic: 'breaking-news' },
            },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledTwice(sendStub);
    });

    it('broadcasts a trigger topic once when it evicts the topics of two integration overrides', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const androidIntegration = { ...fcmIntegration, _id: '507f1f77bcf86cd799439022', identifier: 'fcm-android' };
      const selectIntegrationExecute = sinon.stub().resolves({ integration: fcmIntegration });
      selectIntegrationExecute
        .withArgs(sinon.match({ id: androidIntegration._id }))
        .resolves({ integration: androidIntegration });

      const result = await buildUsecase(undefined, selectIntegrationExecute).execute(
        buildCommand({
          channels: [fcmChannelWithTokens, { ...fcmChannelWithTokens, _integrationId: androidIntegration._id }],
          providerOverrides: {
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: {
              [fcmIntegration.identifier]: { topic: 'ios-news' },
              [androidIntegration.identifier]: { topic: 'android-news' },
            },
          },
          overrides: { providers: { [PushProviderIdEnum.FCM]: { topic: 'breaking-news' } } } as never,
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(sendStub.firstCall.args[0].bridgeProviderData).to.deep.equal({ topic: 'breaking-news' });
    });

    it('sends a provider-wide topic through the selected integration, not the subscriber-bound one', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      const getHandlerStub = sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const legacyIntegration = { ...fcmIntegration, _id: '507f1f77bcf86cd799439044', identifier: 'fcm-legacy' };
      const selectIntegrationExecute = sinon.stub().resolves({ integration: fcmIntegration });
      selectIntegrationExecute
        .withArgs(sinon.match({ id: legacyIntegration._id }))
        .resolves({ integration: legacyIntegration });

      const result = await buildUsecase(undefined, selectIntegrationExecute).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, _integrationId: legacyIntegration._id }],
          providerOverrides: { topic: 'orders' },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(getHandlerStub.firstCall.args[0]).to.include({ _id: fcmIntegration._id });
    });

    it('keeps an integration broadcast that repeats the provider-wide topic on another integration', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      const getHandlerStub = sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const otherIntegration = { ...fcmIntegration, _id: '507f1f77bcf86cd799439055', identifier: 'fcm-other' };
      const selectIntegrationExecute = sinon.stub().resolves({ integration: fcmIntegration });
      selectIntegrationExecute
        .withArgs(sinon.match({ id: otherIntegration._id }))
        .resolves({ integration: otherIntegration });

      const result = await buildUsecase(undefined, selectIntegrationExecute).execute(
        buildCommand({
          channels: [fcmChannelWithTokens, { ...fcmChannelWithTokens, _integrationId: otherIntegration._id }],
          providerOverrides: {
            topic: 'news',
            [INTEGRATION_OVERRIDES_OUTPUT_KEY]: { [otherIntegration.identifier]: { topic: 'news' } },
          },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledTwice(sendStub);
      sinon.assert.calledWith(getHandlerStub, sinon.match({ _id: fcmIntegration._id }));
      sinon.assert.calledWith(getHandlerStub, sinon.match({ _id: otherIntegration._id }));
    });

    it('falls back to the selected integration when the subscriber channel integration is inactive', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      const getHandlerStub = sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const inactiveIntegrationId = '507f1f77bcf86cd799439066';
      const selectIntegrationExecute = sinon.stub().resolves({ integration: fcmIntegration });
      selectIntegrationExecute.withArgs(sinon.match({ id: inactiveIntegrationId })).resolves(undefined);

      const result = await buildUsecase(undefined, selectIntegrationExecute).execute(
        buildCommand({
          channels: [{ ...fcmChannelWithTokens, _integrationId: inactiveIntegrationId }],
          providerOverrides: { tokens: ['override-token-1'] },
        })
      );

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      sinon.assert.calledOnce(sendStub);
      expect(getHandlerStub.firstCall.args[0]).to.include({ _id: fcmIntegration._id });
    });
  });

  describe('workflow identifiers on push webhooks', () => {
    function buildPersistedMessageRepository() {
      return {
        create: sinon.stub().callsFake(async (doc: Record<string, unknown>) => ({ _id: 'message_1', ...doc })),
        update: sinon.stub().resolves(undefined),
        updateMessageStatus: sinon.stub().resolves(undefined),
      };
    }

    it('includes workflowId and templateIdentifier on message.sent', async () => {
      const sendStub = sinon.stub().resolves({ id: 'fcm_1' });
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const messageRepository = buildPersistedMessageRepository();
      const sendWebhookExecute = sinon.stub().resolves(undefined);
      const result = await buildUsecase(
        messageRepository,
        sinon.stub().resolves({ integration: fcmIntegration }),
        sendWebhookExecute
      ).execute(buildCommand());

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      expect(messageRepository.create.firstCall.args[0].templateIdentifier).to.equal('wf-identifier');

      const sentEvent = sendWebhookExecute.firstCall.args[0];
      expect(sentEvent.eventType).to.equal(WebhookEventEnum.MESSAGE_SENT);
      expect(sentEvent.payload.object.channel).to.equal(ChannelTypeEnum.PUSH);
      expect(sentEvent.payload.object.templateIdentifier).to.equal('wf-identifier');
      expect(sentEvent.payload.object.workflowId).to.equal('wf-identifier');
    });

    it('includes workflowId and templateIdentifier on message.failed', async () => {
      const sendStub = sinon.stub().rejects(new Error('provider down'));
      sinon.stub(PushFactory.prototype, 'getHandler').returns({ send: sendStub } as never);

      const messageRepository = buildPersistedMessageRepository();
      const sendWebhookExecute = sinon.stub().resolves(undefined);
      const result = await buildUsecase(
        messageRepository,
        sinon.stub().resolves({ integration: fcmIntegration }),
        sendWebhookExecute
      ).execute(buildCommand());

      expect(result.status).to.equal(SendMessageStatus.FAILED);
      expect(messageRepository.create.firstCall.args[0].templateIdentifier).to.equal('wf-identifier');

      const failedEvent = sendWebhookExecute.firstCall.args[0];
      expect(failedEvent.eventType).to.equal(WebhookEventEnum.MESSAGE_FAILED);
      expect(failedEvent.payload.object.channel).to.equal(ChannelTypeEnum.PUSH);
      expect(failedEvent.payload.object.templateIdentifier).to.equal('wf-identifier');
      expect(failedEvent.payload.object.workflowId).to.equal('wf-identifier');
    });
  });

  describe('invalid device token removal', () => {
    function buildRemovalUsecase(isTokenInvalid: boolean) {
      const sendStub = sinon
        .stub()
        .rejects(
          new Error(
            'Sending message failed due to "Device unregistered." (messaging/registration-token-not-registered)'
          )
        );
      const isTokenInvalidStub = sinon.stub().returns(isTokenInvalid);
      const getHandlerStub = sinon
        .stub(PushFactory.prototype, 'getHandler')
        .returns({ send: sendStub, isTokenInvalid: isTokenInvalidStub } as never);
      const subscriberRepository = { update: sinon.stub().resolves(undefined) };
      const invalidateCache = { invalidateByKey: sinon.stub().resolves(undefined) };
      const sendWebhookExecute = sinon.stub().resolves(undefined);

      const usecase = new SendMessagePush(
        subscriberRepository as never,
        {
          create: sinon.stub().callsFake(async (doc: Record<string, unknown>) => ({ _id: 'message_1', ...doc })),
          update: sinon.stub().resolves(undefined),
          updateMessageStatus: sinon.stub().resolves(undefined),
        } as never,
        { execute: sinon.stub().resolves(undefined) } as never,
        {} as never,
        { execute: sinon.stub().resolves({ integration: fcmIntegration }) } as never,
        {} as never,
        { execute: sinon.stub().resolves({ messageTemplate: undefined }) } as never,
        {
          get: () => ({
            getTranslationsList: async () => ({ namespaces: [], resources: {}, defaultLocale: 'en' }),
          }),
        } as never,
        { execute: sendWebhookExecute } as never,
        invalidateCache as never,
        { getFlag: sinon.stub().resolves(false) } as never
      );

      return { usecase, getHandlerStub, isTokenInvalidStub, subscriberRepository, sendWebhookExecute };
    }

    it('pulls the token from the subscriber and reuses the send handler', async () => {
      const { usecase, getHandlerStub, isTokenInvalidStub, subscriberRepository, sendWebhookExecute } =
        buildRemovalUsecase(true);

      const result = await usecase.execute(buildCommand());

      expect(result.status).to.equal(SendMessageStatus.FAILED);
      sinon.assert.calledOnce(getHandlerStub);
      sinon.assert.calledOnceWithExactly(
        isTokenInvalidStub,
        'Sending message failed due to "Device unregistered." (messaging/registration-token-not-registered)'
      );
      sinon.assert.calledOnceWithExactly(
        subscriberRepository.update,
        { _environmentId: 'env_1', _id: '_sub_1', 'channels._integrationId': fcmIntegration._id },
        { $pull: { 'channels.$.credentials.deviceTokens': 'device-token-1' } }
      );
      expect(sendWebhookExecute.firstCall.args[0].payload.error.push.reason).to.equal('token_invalid');
    });

    it('keeps the token when the provider does not flag it as invalid', async () => {
      const { usecase, subscriberRepository, sendWebhookExecute } = buildRemovalUsecase(false);

      await usecase.execute(buildCommand());

      sinon.assert.notCalled(subscriberRepository.update);
      expect(sendWebhookExecute.firstCall.args[0].payload.error.push.reason).to.equal('generic_error');
    });
  });
});
