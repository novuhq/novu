import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CacheService,
  ChannelFactory,
  decryptCredentials,
  encryptCredentials,
  GetDecryptedIntegrations,
  type IMailHandler,
  InstrumentUsecase,
  type ISmsHandler,
} from '@novu/application-generic';
import { ChannelEndpointRepository, IntegrationEntity, IntegrationRepository } from '@novu/dal';
import { SNSSmsProvider, type SnsDestinationCheck, TelegramChatProvider } from '@novu/providers';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  EmailProviderIdEnum,
  ENDPOINT_TYPES,
  type ICredentials,
  providers,
  SmsProviderIdEnum,
} from '@novu/shared';
import { assertProviderLookupLimit } from '../../utils/assert-provider-lookup-limit';
import { extractMetaError, sendWhatsAppTemplate } from '../whatsapp/whatsapp-graph-api.utils';
import { SendIntegrationTestMessageCommand } from './send-integration-test-message.command';

export type SendIntegrationTestMessageResult = {
  sent: true;
  /** Where the message went: the signed-in user's own address, or the number they typed. */
  to?: string;
  /** Something the sender should know although the provider took the message, such as a check Novu couldn't run. */
  note?: string;
};

/** Why a test couldn't be sent, for the dashboard to tell apart from a provider's refusal. */
export enum TestMessageErrorCodeEnum {
  /** The provider has no test send. */
  UNSUPPORTED = 'unsupported',
  /** The recipient has a step to do first, such as starting the Telegram bot. */
  RECIPIENT_NOT_READY = 'recipient_not_ready',
  /** The provider, or the integration's own endpoint, refused the message. */
  PROVIDER_REJECTED = 'provider_rejected',
  /** No answer in time. */
  TIMEOUT = 'timeout',
}

/** Shown when an SNS key may publish but not read the account's SMS status: the usual reasons can't be ruled out. */
const SNS_UNCHECKED_NOTE =
  'Novu couldn’t check the SMS sandbox or opt-outs with this key. Add the status-check actions to its IAM policy to see why a text doesn’t arrive.';

/** Asks AWS about the number with the integration's own credentials. Read-only. */
function checkSnsDestination(credentials: ICredentials, to: string): Promise<SnsDestinationCheck> {
  return new SNSSmsProvider({
    accessKeyId: credentials.apiKey,
    secretAccessKey: credentials.secretKey,
    region: credentials.region,
  }).checkDestination(to);
}

const TEST_SUBJECT = 'Your Novu test email';
const TEST_TEXT =
  'This is a test message from Novu. Your integration is set up and can send notifications to your users.';
const TEST_HTML = `<div style="font-family: -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif; font-size: 14px; line-height: 20px; color: #0e121b;"><p style="margin: 0 0 8px;"><strong>It works.</strong></p><p style="margin: 0;">${TEST_TEXT}</p></div>`;

/** A number from the range reserved for examples: an SMS webhook test goes to the user's endpoint, not to a phone. */
const SAMPLE_PHONE_NUMBER = '+15555550100';

/** E.164, as the dashboard asks for it. */
const PHONE_PATTERN = /^\+[1-9]\d{6,14}$/;

/** Providers whose test goes to a phone number the user types: there is no number of theirs on file to use. */
const TYPED_PHONE_PROVIDERS: ReadonlySet<string> = new Set([
  SmsProviderIdEnum.Twilio,
  SmsProviderIdEnum.SNS,
  ChatProviderIdEnum.WhatsAppBusiness,
]);

/**
 * WhatsApp only takes free text from a business within 24 hours of the person's last message to it. A template has
 * no such window, so the test is one: Meta's own `hello_world`, or the sample Novu's managed app is approved for.
 */
const WHATSAPP_TEMPLATE_LANGUAGE = 'en_US';
const WHATSAPP_MANUAL_TEMPLATE = { templateName: 'hello_world', languageCode: WHATSAPP_TEMPLATE_LANGUAGE };
const WHATSAPP_MANAGED_TEMPLATE = {
  templateName: 'sample_order_confirmation',
  languageCode: WHATSAPP_TEMPLATE_LANGUAGE,
  bodyParameters: ['there', 'TEST-001'],
};

/** What Meta's usual refusals of a first template mean for someone setting up. */
function describeMetaError(code: number | undefined, subcode: number | undefined, said: string, to: string): string {
  if (code === 131030 || subcode === 2494051) {
    return `${to} isn’t on your app’s test recipient list. While the Meta app is in development mode, add the number in its WhatsApp API setup, then try again.`;
  }
  if (code === 131058) {
    return 'This number can’t send the hello_world template: Meta only allows it from its public test numbers. Sending your own approved templates still works.';
  }
  if (code === 190 || code === 463) {
    return 'The access token has expired. Generate a new one in Meta and save it on the integration.';
  }

  return `WhatsApp didn’t take the test message: ${said}`;
}

/** Novu-managed demo integrations: their credentials and quota belong to Novu. */
const NOVU_MANAGED_PROVIDERS: ReadonlySet<string> = new Set([
  EmailProviderIdEnum.Novu,
  SmsProviderIdEnum.Novu,
  ChatProviderIdEnum.Novu,
]);

/** Agent inboxes take mail in; they are not a provider the user sends through. */
const INBOUND_ONLY_EMAIL_PROVIDERS: ReadonlySet<string> = new Set([
  EmailProviderIdEnum.NovuAgent,
  EmailProviderIdEnum.AgentEmailInbox,
]);

/**
 * What the usual setup mistakes look like in a provider's error, and what to do about each. The provider's own words
 * follow the hint, so nothing is lost when a pattern matches something else.
 */
const ERROR_HINTS: { pattern: RegExp; hint: string }[] = [
  {
    pattern: /not verified|not authorized to send|verified sender|sender identity|sender signature|domain is not/i,
    hint: 'The provider doesn’t accept this "from" address yet. Verify the sender or its domain there, then try again.',
  },
  {
    pattern: /sandbox/i,
    hint: 'The account is in sandbox mode, which only sends to addresses verified in the provider.',
  },
  {
    pattern: /invalid login|authentication failed|EAUTH|unauthorized|forbidden|invalid api key|401|403/i,
    hint: 'The provider refused the credentials. Check them in the integration.',
  },
  {
    pattern: /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|unable to resolve hostname|getaddrinfo/i,
    hint: 'Novu couldn’t reach the server. Check the host and port.',
  },
];

/**
 * The reason inside the provider's HTTP response, where an SDK keeps it apart from its own generic message:
 * SendGrid and Mailjet-style `response.body.errors[0].message`, or an axios-style `response.data.message`.
 */
function readResponseReason(error: unknown): string | undefined {
  const response = (error as { response?: { body?: unknown; data?: unknown } } | null)?.response;
  const payload = (response?.body ?? response?.data) as
    | { errors?: { message?: unknown }[]; message?: unknown; error?: unknown }
    | undefined;
  if (!payload || typeof payload !== 'object') return undefined;

  const reason = [payload.errors?.[0]?.message, payload.message, payload.error].find(
    (candidate) => typeof candidate === 'string' && candidate.trim() !== ''
  );

  return reason as string | undefined;
}

function describeProviderError(error: unknown): string {
  const raw =
    readResponseReason(error) ?? (error instanceof Error ? error.message : typeof error === 'string' ? error : '');
  const said = raw.trim().slice(0, 500);
  const hint = ERROR_HINTS.find(({ pattern }) => pattern.test(said))?.hint;

  if (!said) return hint ?? 'The provider refused the test message without saying why.';

  return hint ? `${hint} (${said})` : `The provider didn’t take the test message: ${said}`;
}

function refuse(code: TestMessageErrorCodeEnum, message: string): never {
  throw new BadRequestException({ message, code });
}

/**
 * "Send a test" from the integration store: one fixed message through an integration. The caller never chooses the
 * content, and chooses the recipient only where there is no other way: a phone number, for SMS and WhatsApp. That
 * and the per-user limit keep it from being a way to send anything to anyone with someone's stored credentials.
 *
 * Each kind of provider has its own recipient:
 * - email providers: the signed-in user's email;
 * - Email Webhook and SMS Webhook: the integration's own endpoint, with a sample message;
 * - Twilio, SNS and WhatsApp: a phone number the user types, since Novu has none of theirs. WhatsApp gets a
 *   template, which needs no earlier message from that person;
 * - Telegram: the chat the signed-in user linked by starting the bot. Chat apps that only message people who acted
 *   first all work this way: without that link the send is refused as `recipient_not_ready`, naming the step.
 *
 * Runs only on an explicit click, never on the trigger → worker → provider path, and stores no message.
 */
@Injectable()
export class SendIntegrationTestMessage {
  /** Per user, per minute. The dashboard skips the API rate limiter, and each send reaches a third party. */
  static SENDS_PER_MINUTE = 5;

  /**
   * How long one send may take. Providers bring their own clients and retries (Email Webhook retries for minutes),
   * so the cap is enforced here.
   */
  static SEND_TIMEOUT_MS = 20_000;

  /** The call to Meta, here so tests can replace it. */
  static sendWhatsAppTemplate = sendWhatsAppTemplate;

  /** The calls to AWS about an SNS number, here so tests can replace them. */
  static checkSnsDestination = checkSnsDestination;

  constructor(
    private integrationRepository: IntegrationRepository,
    private channelEndpointRepository: ChannelEndpointRepository,
    private cacheService: CacheService
  ) {}

  @InstrumentUsecase()
  async execute(command: SendIntegrationTestMessageCommand): Promise<SendIntegrationTestMessageResult> {
    const encryptedIntegration = await this.findIntegration(command);
    const send = this.resolveSend(encryptedIntegration, command);

    await assertProviderLookupLimit(this.cacheService, {
      keyPrefix: 'integration-test-message',
      organizationId: `${command.organizationId}:${command.userId}`,
      message: 'Too many test messages. Wait a minute, then try again.',
      limit: SendIntegrationTestMessage.SENDS_PER_MINUTE,
    });

    let timer: NodeJS.Timeout | undefined;
    let expired = false;
    const deadline = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve('timeout');
      }, SendIntegrationTestMessage.SEND_TIMEOUT_MS);
    });

    try {
      // The race doesn't stop the send: a slow check must not start one after the user was told it timed out.
      const outcome = await Promise.race([send(() => expired), deadline]);
      if (outcome === 'timeout') {
        refuse(TestMessageErrorCodeEnum.TIMEOUT, 'The provider didn’t answer in time. Try again in a moment.');
      }

      return outcome;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;

      refuse(TestMessageErrorCodeEnum.PROVIDER_REJECTED, describeProviderError(error));
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The saved integration, scoped to the caller's environment, or one built in memory from the credentials typed into
   * the connect form. Built ones are encrypted like saved ones, so both take the same send; nothing is stored.
   */
  private async findIntegration(command: SendIntegrationTestMessageCommand): Promise<IntegrationEntity> {
    if (command.integrationId) {
      const integration = await this.integrationRepository.findOne({
        _id: command.integrationId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      });
      if (!integration) throw new NotFoundException('Integration not found.');

      return integration;
    }

    const provider = providers.find((item) => item.id === command.unsaved?.providerId);
    if (!command.unsaved || !provider) throw new NotFoundException('Provider not found.');

    return {
      providerId: provider.id,
      channel: provider.channel,
      credentials: encryptCredentials(command.unsaved.credentials),
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
    } as IntegrationEntity;
  }

  /** Picks the send for the provider, refusing before anything is decrypted or counted when there is none. */
  private resolveSend(
    integration: IntegrationEntity,
    command: SendIntegrationTestMessageCommand
  ): (isExpired: () => boolean) => Promise<SendIntegrationTestMessageResult> {
    const { providerId, channel } = integration;

    if (NOVU_MANAGED_PROVIDERS.has(providerId)) {
      refuse(TestMessageErrorCodeEnum.UNSUPPORTED, 'Novu manages this demo integration, so there’s nothing to test.');
    }

    if (channel === ChannelTypeEnum.EMAIL && !INBOUND_ONLY_EMAIL_PROVIDERS.has(providerId)) {
      const { email } = command;
      if (!email) {
        refuse(TestMessageErrorCodeEnum.RECIPIENT_NOT_READY, 'Your account has no email address to send the test to.');
      }

      return () => this.sendEmail(integration, email);
    }

    if (TYPED_PHONE_PROVIDERS.has(providerId)) {
      const to = command.to?.trim();
      if (!to || !PHONE_PATTERN.test(to)) {
        refuse(
          TestMessageErrorCodeEnum.RECIPIENT_NOT_READY,
          'Enter the phone number to send the test to, with its country code, like +14155550123.'
        );
      }

      return providerId === ChatProviderIdEnum.WhatsAppBusiness
        ? () => this.sendWhatsApp(integration, to)
        : (isExpired) => this.sendSms(integration, to, isExpired);
    }

    if (providerId === SmsProviderIdEnum.GenericSms) return () => this.sendSms(integration, SAMPLE_PHONE_NUMBER);
    if (providerId === ChatProviderIdEnum.Telegram) {
      // The chat to message is linked to a saved bot: before that, there is no one to send to.
      if (!integration.identifier) {
        refuse(TestMessageErrorCodeEnum.RECIPIENT_NOT_READY, 'Connect the bot first, then start it in Telegram.');
      }

      return () => this.sendTelegram(integration, command);
    }

    return refuse(TestMessageErrorCodeEnum.UNSUPPORTED, 'Test messages aren’t available for this provider yet.');
  }

  /** To the signed-in user. For Email Webhook that address is only in the payload their endpoint receives. */
  private async sendEmail(integration: IntegrationEntity, email: string): Promise<SendIntegrationTestMessageResult> {
    const decrypted = GetDecryptedIntegrations.getDecryptedCredentials(integration);
    const from = decrypted.credentials?.from;
    // A fresh factory per send: factories reuse handler instances, and building one swaps its provider.
    const handler = new ChannelFactory().getHandler(decrypted, 'email', { from }) as IMailHandler;

    await handler.send({
      to: [email],
      subject: TEST_SUBJECT,
      html: TEST_HTML,
      text: TEST_TEXT,
      from,
      id: `novu-test-${Date.now()}`,
    });

    return integration.providerId === EmailProviderIdEnum.EmailWebhook ? { sent: true } : { sent: true, to: email };
  }

  /** To the typed number, or for SMS Webhook a sample one: that request only reaches the user's endpoint. */
  private async sendSms(
    integration: IntegrationEntity,
    to: string,
    isExpired: () => boolean = () => false
  ): Promise<SendIntegrationTestMessageResult> {
    const decrypted = GetDecryptedIntegrations.getDecryptedCredentials(integration);
    const note =
      integration.providerId === SmsProviderIdEnum.SNS
        ? await this.checkSnsBeforeSend(decrypted.credentials ?? {}, to)
        : undefined;
    if (isExpired()) {
      refuse(TestMessageErrorCodeEnum.TIMEOUT, 'The provider didn’t answer in time. Try again in a moment.');
    }
    const handler = new ChannelFactory().getHandler(decrypted, 'sms') as ISmsHandler;

    await handler.send({ to, content: TEST_TEXT, from: decrypted.credentials?.from });

    if (to === SAMPLE_PHONE_NUMBER) return { sent: true };

    return note ? { sent: true, to, note } : { sent: true, to };
  }

  /**
   * SNS accepts a text it will then drop: to a number its SMS sandbox hasn't verified, or to one that opted out.
   * Refuses those here, naming the reason, since the send itself would report success. Returns a note when the key
   * may not ask AWS something the answer depends on, as a publish-only one may not.
   */
  private async checkSnsBeforeSend(credentials: ICredentials, to: string): Promise<string | undefined> {
    const check = await SendIntegrationTestMessage.checkSnsDestination(credentials, to);

    if (check.isOptedOut) {
      refuse(
        TestMessageErrorCodeEnum.RECIPIENT_NOT_READY,
        `${to} has opted out of SMS from this AWS account, so SNS won’t deliver to it. Opt it back in under SNS, Text messaging (SMS), or try another number.`
      );
    }

    if (check.isInSandbox && check.isVerifiedInSandbox === false) {
      refuse(
        TestMessageErrorCodeEnum.RECIPIENT_NOT_READY,
        `Your AWS account is in the SMS sandbox in this region, and ${to} isn’t a verified number there. Verify it under SNS, Text messaging (SMS), or request production access.`
      );
    }

    const unchecked =
      check.isOptedOut === undefined ||
      check.isInSandbox === undefined ||
      (check.isInSandbox && check.isVerifiedInSandbox === undefined);

    return unchecked ? SNS_UNCHECKED_NOTE : undefined;
  }

  /** A template to the typed number, so it arrives without that person having messaged the business first. */
  private async sendWhatsApp(integration: IntegrationEntity, to: string): Promise<SendIntegrationTestMessageResult> {
    const credentials = decryptCredentials(integration.credentials ?? {});
    const accessToken = typeof credentials.apiToken === 'string' ? credentials.apiToken.trim() : '';
    const phoneNumberId =
      typeof credentials.phoneNumberIdentification === 'string' ? credentials.phoneNumberIdentification.trim() : '';
    if (!accessToken || !phoneNumberId) {
      refuse(TestMessageErrorCodeEnum.PROVIDER_REJECTED, 'The integration has no access token or phone number ID yet.');
    }

    const template = credentials.isNovuManaged === true ? WHATSAPP_MANAGED_TEMPLATE : WHATSAPP_MANUAL_TEMPLATE;
    const response = await SendIntegrationTestMessage.sendWhatsAppTemplate({
      accessToken,
      phoneNumberId,
      // Meta takes the digits alone.
      to: to.replace(/\D/g, ''),
      ...template,
    });

    const error = extractMetaError(response.body);
    if (error || response.statusCode >= 400) {
      refuse(
        TestMessageErrorCodeEnum.PROVIDER_REJECTED,
        describeMetaError(
          error?.code,
          error?.subcode,
          error?.message ?? `Meta returned HTTP ${response.statusCode}`,
          to
        )
      );
    }

    return { sent: true, to };
  }

  /**
   * To the chat the signed-in user linked: opening the bot's deep link and pressing Start is the first message
   * Telegram requires, and it leaves a `telegram_chat` endpoint for their subscriber.
   */
  private async sendTelegram(
    integration: IntegrationEntity,
    command: SendIntegrationTestMessageCommand
  ): Promise<SendIntegrationTestMessageResult> {
    const endpoints = await this.channelEndpointRepository.find(
      {
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        integrationIdentifier: integration.identifier,
        subscriberId: command.subscriberId,
        type: ENDPOINT_TYPES.TELEGRAM_CHAT,
      },
      undefined,
      { sort: { createdAt: -1 }, limit: 1 }
    );
    const endpoint = endpoints[0];
    const chatId = (endpoint?.endpoint as { chatId?: string } | undefined)?.chatId;
    if (!endpoint || !chatId) {
      refuse(TestMessageErrorCodeEnum.RECIPIENT_NOT_READY, 'Open the bot in Telegram and press Start first.');
    }

    const botToken = decryptCredentials(integration.credentials ?? {}).apiToken;
    if (!botToken) refuse(TestMessageErrorCodeEnum.PROVIDER_REJECTED, 'The integration has no bot token.');

    await new TelegramChatProvider({ botToken }).sendMessage({
      content: TEST_TEXT,
      channelData: { type: ENDPOINT_TYPES.TELEGRAM_CHAT, endpoint: { chatId }, identifier: endpoint.identifier },
    });

    return { sent: true };
  }
}
