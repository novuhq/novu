import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { ChannelFactory } from '@novu/application-generic';
import { TelegramChatProvider } from '@novu/providers';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  EmailProviderIdEnum,
  ENDPOINT_TYPES,
  PushProviderIdEnum,
  SmsProviderIdEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SendIntegrationTestMessageCommand } from './send-integration-test-message.command';
import { SendIntegrationTestMessage } from './send-integration-test-message.usecase';

const MOCK_INTEGRATION_ID = '69f84d848bed9b0a73216d96';
const MOCK_ENVIRONMENT_ID = '69f84d848bed9b0a73216d98';
const MOCK_ORGANIZATION_ID = '69f84d848bed9b0a73216d99';
const MOCK_USER_ID = '69f84d848bed9b0a73216d9a';
const MOCK_EMAIL = 'me@example.com';

function buildHarness({
  providerId = EmailProviderIdEnum.SendGrid as string,
  channel = ChannelTypeEnum.EMAIL,
  integration = { _id: MOCK_INTEGRATION_ID, providerId, channel, identifier: 'provider', credentials: {} } as Record<
    string,
    unknown
  > | null,
  endpoint = { identifier: 'endpoint-1', type: ENDPOINT_TYPES.TELEGRAM_CHAT, endpoint: { chatId: '42' } } as Record<
    string,
    unknown
  > | null,
  sendsThisMinute = 1,
} = {}) {
  const integrationRepository = { findOne: sinon.stub().resolves(integration) };
  const channelEndpointRepository = { find: sinon.stub().resolves(endpoint ? [endpoint] : []) };
  const cacheService = {
    setIfNotExist: sinon.stub().resolves(sendsThisMinute === 1 ? 'OK' : null),
    incrIfExistsAtomic: sinon.stub().resolves(sendsThisMinute),
  };
  const usecase = new SendIntegrationTestMessage(
    integrationRepository as any,
    channelEndpointRepository as any,
    cacheService as any
  );

  return { usecase, integrationRepository, channelEndpointRepository, cacheService };
}

const command = {
  environmentId: MOCK_ENVIRONMENT_ID,
  organizationId: MOCK_ORGANIZATION_ID,
  userId: MOCK_USER_ID,
  integrationId: MOCK_INTEGRATION_ID,
  email: MOCK_EMAIL,
  subscriberId: MOCK_USER_ID,
} as SendIntegrationTestMessageCommand;

async function expectRefused(promise: Promise<unknown>, code: string, message: string) {
  try {
    await promise;
    expect.fail('Expected BadRequestException');
  } catch (error) {
    expect(error).to.be.instanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as { message: string; code: string };
    expect(response.code).to.equal(code);
    expect(response.message).to.include(message);
  }
}

describe('SendIntegrationTestMessage', () => {
  let send: sinon.SinonStub;
  let getHandler: sinon.SinonStub;
  let sendTelegram: sinon.SinonStub;

  beforeEach(() => {
    send = sinon.stub().resolves({ id: '1' });
    getHandler = sinon.stub(ChannelFactory.prototype, 'getHandler').returns({ send } as any);
    sendTelegram = sinon.stub(TelegramChatProvider.prototype, 'sendMessage').resolves({ id: '1', date: '' });
  });

  afterEach(() => sinon.restore());

  it('emails the signed-in user, and nobody else, through the integration', async () => {
    const { usecase, integrationRepository } = buildHarness();

    const result = await usecase.execute(command);

    expect(integrationRepository.findOne.firstCall.args[0]).to.deep.equal({
      _id: MOCK_INTEGRATION_ID,
      _environmentId: MOCK_ENVIRONMENT_ID,
      _organizationId: MOCK_ORGANIZATION_ID,
    });
    expect(getHandler.firstCall.args[1]).to.equal('email');
    expect(send.firstCall.args[0].to).to.deep.equal([MOCK_EMAIL]);
    expect(result).to.deep.equal({ sent: true, to: MOCK_EMAIL });
  });

  it('is not found for an integration outside the environment', async () => {
    const { usecase } = buildHarness({ integration: null });

    try {
      await usecase.execute(command);
      expect.fail('Expected NotFoundException');
    } catch (error) {
      expect(error).to.be.instanceOf(NotFoundException);
    }
    expect(send.called).to.equal(false);
  });

  it('refuses the Novu demo providers', async () => {
    const { usecase } = buildHarness({ providerId: EmailProviderIdEnum.Novu });

    await expectRefused(usecase.execute(command), 'unsupported', 'demo integration');
    expect(send.called).to.equal(false);
  });

  it('refuses providers without a test send, before counting the attempt', async () => {
    const { usecase, cacheService } = buildHarness({
      providerId: PushProviderIdEnum.FCM,
      channel: ChannelTypeEnum.PUSH,
    });

    await expectRefused(usecase.execute(command), 'unsupported', 'aren’t available');
    expect(cacheService.setIfNotExist.called).to.equal(false);
  });

  it('refuses an email test for a user without an email address', async () => {
    const { usecase } = buildHarness();

    await expectRefused(usecase.execute({ ...command, email: undefined }), 'recipient_not_ready', 'no email address');
  });

  it('sends a sample to the endpoint of an email webhook without naming a recipient back', async () => {
    const { usecase } = buildHarness({ providerId: EmailProviderIdEnum.EmailWebhook });

    expect(await usecase.execute(command)).to.deep.equal({ sent: true });
    expect(send.calledOnce).to.equal(true);
  });

  it('sends a sample SMS to the endpoint of an SMS webhook', async () => {
    const { usecase } = buildHarness({ providerId: SmsProviderIdEnum.GenericSms, channel: ChannelTypeEnum.SMS });

    expect(await usecase.execute(command)).to.deep.equal({ sent: true });
    expect(getHandler.firstCall.args[1]).to.equal('sms');
    expect(send.firstCall.args[0].to).to.equal('+15555550100');
  });

  it('texts the number the user typed through an SMS provider', async () => {
    const { usecase } = buildHarness({ providerId: SmsProviderIdEnum.Twilio, channel: ChannelTypeEnum.SMS });

    expect(await usecase.execute({ ...command, to: '+14155550123' })).to.deep.equal({ sent: true, to: '+14155550123' });
    expect(send.firstCall.args[0].to).to.equal('+14155550123');
  });

  describe('SNS', () => {
    const TO = '+14155550123';
    const sns = () => buildHarness({ providerId: SmsProviderIdEnum.SNS, channel: ChannelTypeEnum.SMS });

    it('texts a number AWS has nothing against', async () => {
      const check = sinon
        .stub(SendIntegrationTestMessage, 'checkSnsDestination')
        .resolves({ isInSandbox: true, isVerifiedInSandbox: true, isOptedOut: false });

      expect(await sns().usecase.execute({ ...command, to: TO })).to.deep.equal({ sent: true, to: TO });
      expect(check.firstCall.args[1]).to.equal(TO);
      expect(send.calledOnce).to.equal(true);
    });

    it('refuses a number the SMS sandbox has not verified, instead of a send AWS would drop', async () => {
      sinon
        .stub(SendIntegrationTestMessage, 'checkSnsDestination')
        .resolves({ isInSandbox: true, isVerifiedInSandbox: false, isOptedOut: false });

      await expectRefused(sns().usecase.execute({ ...command, to: TO }), 'recipient_not_ready', 'SMS sandbox');
      expect(send.called).to.equal(false);
    });

    it('refuses a number that opted out', async () => {
      sinon.stub(SendIntegrationTestMessage, 'checkSnsDestination').resolves({ isInSandbox: false, isOptedOut: true });

      await expectRefused(sns().usecase.execute({ ...command, to: TO }), 'recipient_not_ready', 'opted out');
      expect(send.called).to.equal(false);
    });

    it('sends with a note when the key may not ask AWS, as a publish-only key may not', async () => {
      sinon.stub(SendIntegrationTestMessage, 'checkSnsDestination').resolves({});

      const result = await sns().usecase.execute({ ...command, to: TO });

      expect(result.sent).to.equal(true);
      expect(result.note).to.include('couldn’t check the SMS sandbox');
      expect(send.calledOnce).to.equal(true);
    });

    it('sends with a note when, in the sandbox, the key may not read its verified numbers', async () => {
      sinon.stub(SendIntegrationTestMessage, 'checkSnsDestination').resolves({ isInSandbox: true, isOptedOut: false });

      const result = await sns().usecase.execute({ ...command, to: TO });

      expect(result).to.include({ sent: true, to: TO });
      expect(result.note).to.include('couldn’t check the SMS sandbox');
    });

    it('sends with a note when the opt-out check is the only one the key may not make', async () => {
      sinon.stub(SendIntegrationTestMessage, 'checkSnsDestination').resolves({ isInSandbox: false });

      expect((await sns().usecase.execute({ ...command, to: TO })).note).to.include('couldn’t check the SMS sandbox');
    });

    it('sends no note when the account is out of the sandbox and the number has not opted out', async () => {
      sinon.stub(SendIntegrationTestMessage, 'checkSnsDestination').resolves({ isInSandbox: false, isOptedOut: false });

      expect(await sns().usecase.execute({ ...command, to: TO })).to.deep.equal({ sent: true, to: TO });
    });

    it('does not send after the check outlasted the timeout the user was already told about', async () => {
      const original = SendIntegrationTestMessage.SEND_TIMEOUT_MS;
      SendIntegrationTestMessage.SEND_TIMEOUT_MS = 5;
      let finishCheck: () => void = () => {};
      sinon.stub(SendIntegrationTestMessage, 'checkSnsDestination').returns(
        new Promise((resolve) => {
          finishCheck = () => resolve({ isInSandbox: false, isOptedOut: false });
        })
      );

      try {
        await expectRefused(sns().usecase.execute({ ...command, to: TO }), 'timeout', 'didn’t answer in time');
        finishCheck();
        await new Promise((resolve) => setImmediate(resolve));
        expect(send.called).to.equal(false);
      } finally {
        SendIntegrationTestMessage.SEND_TIMEOUT_MS = original;
      }
    });

    it('reports credentials AWS rejects as the provider’s refusal, without sending', async () => {
      sinon
        .stub(SendIntegrationTestMessage, 'checkSnsDestination')
        .rejects(new Error('The security token included in the request is invalid.'));

      await expectRefused(sns().usecase.execute({ ...command, to: TO }), 'provider_rejected', 'security token');
      expect(send.called).to.equal(false);
    });

    it('checks no other SMS provider', async () => {
      const check = sinon.stub(SendIntegrationTestMessage, 'checkSnsDestination').resolves({});
      const { usecase } = buildHarness({ providerId: SmsProviderIdEnum.Twilio, channel: ChannelTypeEnum.SMS });

      expect(await usecase.execute({ ...command, to: TO })).to.deep.equal({ sent: true, to: TO });
      expect(check.called).to.equal(false);
    });
  });

  it('asks for a phone number before an SMS or WhatsApp test, without counting the attempt', async () => {
    const { usecase, cacheService } = buildHarness({ providerId: SmsProviderIdEnum.SNS, channel: ChannelTypeEnum.SMS });

    await expectRefused(usecase.execute(command), 'recipient_not_ready', 'Enter the phone number');
    await expectRefused(usecase.execute({ ...command, to: '4155550123' }), 'recipient_not_ready', 'country code');
    expect(cacheService.setIfNotExist.called).to.equal(false);
    expect(send.called).to.equal(false);
  });

  it('sends WhatsApp a template, so the recipient need not have messaged first', async () => {
    const sendTemplate = sinon
      .stub(SendIntegrationTestMessage, 'sendWhatsAppTemplate')
      .resolves({ body: { messages: [{ id: 'wamid.1' }] }, statusCode: 200 });
    const { usecase } = buildHarness({
      integration: {
        _id: MOCK_INTEGRATION_ID,
        providerId: ChatProviderIdEnum.WhatsAppBusiness,
        channel: ChannelTypeEnum.CHAT,
        identifier: 'whatsapp',
        credentials: { apiToken: 'token', phoneNumberIdentification: '1234' },
      },
    });

    expect(await usecase.execute({ ...command, to: '+14155550123' })).to.deep.equal({ sent: true, to: '+14155550123' });
    expect(sendTemplate.firstCall.args[0]).to.deep.include({
      phoneNumberId: '1234',
      to: '14155550123',
      templateName: 'hello_world',
    });
  });

  it('says what to do when Meta refuses a number that is not a test recipient', async () => {
    sinon.stub(SendIntegrationTestMessage, 'sendWhatsAppTemplate').resolves({
      body: { error: { code: 131030, message: 'Recipient phone number not in allowed list' } },
      statusCode: 400,
    });
    const { usecase } = buildHarness({
      integration: {
        _id: MOCK_INTEGRATION_ID,
        providerId: ChatProviderIdEnum.WhatsAppBusiness,
        channel: ChannelTypeEnum.CHAT,
        identifier: 'whatsapp',
        credentials: { apiToken: 'token', phoneNumberIdentification: '1234' },
      },
    });

    await expectRefused(
      usecase.execute({ ...command, to: '+14155550123' }),
      'provider_rejected',
      'test recipient list'
    );
  });

  it('messages the Telegram chat the signed-in user linked', async () => {
    const { usecase, channelEndpointRepository } = buildHarness({
      providerId: ChatProviderIdEnum.Telegram,
      channel: ChannelTypeEnum.CHAT,
      integration: {
        _id: MOCK_INTEGRATION_ID,
        providerId: ChatProviderIdEnum.Telegram,
        channel: ChannelTypeEnum.CHAT,
        identifier: 'telegram',
        credentials: { apiToken: '123:abc' },
      },
    });

    await usecase.execute(command);

    expect(channelEndpointRepository.find.firstCall.args[0]).to.deep.equal({
      _environmentId: MOCK_ENVIRONMENT_ID,
      _organizationId: MOCK_ORGANIZATION_ID,
      integrationIdentifier: 'telegram',
      subscriberId: MOCK_USER_ID,
      type: ENDPOINT_TYPES.TELEGRAM_CHAT,
    });
    expect(sendTelegram.firstCall.args[0].channelData).to.deep.include({
      type: ENDPOINT_TYPES.TELEGRAM_CHAT,
      endpoint: { chatId: '42' },
    });
  });

  it('asks the user to start the Telegram bot first when no chat is linked', async () => {
    const { usecase } = buildHarness({
      providerId: ChatProviderIdEnum.Telegram,
      channel: ChannelTypeEnum.CHAT,
      endpoint: null,
    });

    await expectRefused(usecase.execute(command), 'recipient_not_ready', 'press Start first');
    expect(sendTelegram.called).to.equal(false);
  });

  describe('with unsaved credentials from the connect form', () => {
    const unsavedCommand = (providerId: string, credentials: Record<string, string>) =>
      ({
        ...command,
        integrationId: undefined,
        unsaved: { providerId, credentials },
      }) as SendIntegrationTestMessageCommand;

    it('emails the signed-in user through the typed credentials, without reading or saving an integration', async () => {
      const { usecase, integrationRepository } = buildHarness();

      const result = await usecase.execute(
        unsavedCommand(EmailProviderIdEnum.Resend, { apiKey: 're_typed', from: 'hi@example.com' })
      );

      expect(integrationRepository.findOne.called).to.equal(false);
      expect(getHandler.firstCall.args[0].credentials).to.deep.include({ apiKey: 're_typed', from: 'hi@example.com' });
      expect(send.firstCall.args[0].to).to.deep.equal([MOCK_EMAIL]);
      expect(result).to.deep.equal({ sent: true, to: MOCK_EMAIL });
    });

    it('texts the typed number through typed SMS credentials', async () => {
      const { usecase } = buildHarness();

      const result = await usecase.execute({
        ...unsavedCommand(SmsProviderIdEnum.Twilio, { accountSid: 'AC1', token: 't', from: '+15555550123' }),
        to: '+14155550123',
      });

      expect(getHandler.firstCall.args[1]).to.equal('sms');
      expect(result).to.deep.equal({ sent: true, to: '+14155550123' });
    });

    it('is not found for a provider Novu does not know', async () => {
      const { usecase } = buildHarness();

      try {
        await usecase.execute(unsavedCommand('not-a-provider', {}));
        expect.fail('Expected NotFoundException');
      } catch (error) {
        expect(error).to.be.instanceOf(NotFoundException);
      }
      expect(send.called).to.equal(false);
    });

    it('asks to connect a Telegram bot first: the chat to message is linked to a saved one', async () => {
      const { usecase } = buildHarness();

      await expectRefused(
        usecase.execute(unsavedCommand(ChatProviderIdEnum.Telegram, { apiToken: '123:abc' })),
        'recipient_not_ready',
        'Connect the bot first'
      );
      expect(sendTelegram.called).to.equal(false);
    });
  });

  it('reports what the provider said, with a hint for an unverified sender', async () => {
    send.rejects(new Error('The from address does not match a verified Sender Identity.'));
    const { usecase } = buildHarness();

    await expectRefused(usecase.execute(command), 'provider_rejected', 'Verify the sender');
    await expectRefused(usecase.execute(command), 'provider_rejected', 'verified Sender Identity');
  });

  it('reads the reason from the response an SDK error carries, as SendGrid sends it', async () => {
    const sdkError = Object.assign(new Error('Forbidden'), {
      response: { body: { errors: [{ message: 'The from address does not match a verified Sender Identity.' }] } },
    });
    send.rejects(sdkError);
    const { usecase } = buildHarness();

    await expectRefused(usecase.execute(command), 'provider_rejected', 'Verify the sender');
    await expectRefused(usecase.execute(command), 'provider_rejected', 'verified Sender Identity');
  });

  it('gives up on a provider that does not answer in time', async () => {
    const original = SendIntegrationTestMessage.SEND_TIMEOUT_MS;
    SendIntegrationTestMessage.SEND_TIMEOUT_MS = 5;
    send.returns(new Promise(() => {}));
    const { usecase } = buildHarness();

    try {
      await expectRefused(usecase.execute(command), 'timeout', 'didn’t answer in time');
    } finally {
      SendIntegrationTestMessage.SEND_TIMEOUT_MS = original;
    }
  });

  it('stops a user who sends too many in a minute', async () => {
    const { usecase, cacheService } = buildHarness({
      sendsThisMinute: SendIntegrationTestMessage.SENDS_PER_MINUTE + 1,
    });

    try {
      await usecase.execute(command);
      expect.fail('Expected a 429');
    } catch (error) {
      expect(error).to.be.instanceOf(HttpException);
      expect((error as HttpException).getStatus()).to.equal(429);
    }
    expect(cacheService.setIfNotExist.firstCall.args[0]).to.include(`${MOCK_ORGANIZATION_ID}:${MOCK_USER_ID}`);
    expect(send.called).to.equal(false);
  });
});
