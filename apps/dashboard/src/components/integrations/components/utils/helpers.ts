import type { IIntegration } from '@novu/shared';
import {
  AgentRuntimeProviderIdEnum,
  ChannelTypeEnum,
  ChatProviderIdEnum,
  ConfigConfiguration,
  CredentialsKeyEnum,
  EmailProviderIdEnum,
  IConfigCredential,
  PushProviderIdEnum,
  SmsProviderIdEnum,
} from '@novu/shared';

export const CHANNEL_LABELS: Record<ChannelTypeEnum, string> = {
  [ChannelTypeEnum.IN_APP]: 'In-app',
  [ChannelTypeEnum.EMAIL]: 'Email',
  [ChannelTypeEnum.SMS]: 'SMS',
  [ChannelTypeEnum.CHAT]: 'Chat',
  [ChannelTypeEnum.PUSH]: 'Push',
  [ChannelTypeEnum.TOOL]: 'Tool',
};

/** A channel as a noun in a sentence: "email", "push", but "SMS". Empty without a channel. */
export function channelNoun(channel?: ChannelTypeEnum): string {
  if (!channel) return '';
  const label = CHANNEL_LABELS[channel];

  return label === label.toUpperCase() ? label : label.toLowerCase();
}

/** The API returns the stored `createdAt` and `updatedAt`, but the shared type doesn't declare them. */
export function getIntegrationTimestamp(integration: IIntegration, field: 'createdAt' | 'updatedAt') {
  const value = (integration as IIntegration & Partial<Record<'createdAt' | 'updatedAt', unknown>>)[field];

  return typeof value === 'string' ? value : undefined;
}

export function isDemoIntegration(providerId: string) {
  return (
    providerId === EmailProviderIdEnum.Novu ||
    providerId === SmsProviderIdEnum.Novu ||
    providerId === ChatProviderIdEnum.Novu ||
    providerId === AgentRuntimeProviderIdEnum.NovuAnthropic
  );
}

export function getDemoIntegrationTooltipMessage(providerId: string, channel?: string): string {
  if (providerId === AgentRuntimeProviderIdEnum.NovuAnthropic) {
    return 'This is a demo Claude provider for testing only, capped at 10 conversations per month and 100k tokens per conversation. Not suitable for production use.';
  }

  const unit = channel === 'email' ? 'emails' : 'sms';

  return `This is a demo provider for testing purposes only and capped at 300 ${unit} per month. Not suitable for production use.`;
}

export function configurationToCredential(config: ConfigConfiguration): IConfigCredential {
  return {
    key: config.key as CredentialsKeyEnum,
    value: config.value,
    placeholder: config.placeholder,
    dropdown: config.dropdown,
    displayName: config.displayName,
    description: config.description,
    type: config.type,
    required: config.required,
    links: config.links,
    tooltip: {
      text: config.tooltip,
    },
  } as IConfigCredential;
}

const OBJECT_CREDENTIAL_KEYS = new Set<string>([CredentialsKeyEnum.TlsOptions]);

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function credentialValueToInputString(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (value === undefined || value === null) {
    return '';
  }

  if (typeof value === 'object') {
    return JSON.stringify(value, null, 2);
  }

  return String(value);
}

export function cleanCredentials(credentials: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(credentials)) {
    if (value === '' || value === undefined || value === null) continue;

    if (OBJECT_CREDENTIAL_KEYS.has(key) && typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);

        if (isPlainJsonObject(parsed)) {
          cleaned[key] = parsed;
          continue;
        }
      } catch {
        // leave as string, API validation will catch it
      }
    }

    cleaned[key] = value;
  }

  return cleaned;
}

/** Primary integrations can't have routing conditions; making one primary removes them. */
export function hasRoutingConditions(integration: IIntegration) {
  return (
    (!!integration.rules && Object.keys(integration.rules).length > 0) ||
    (!!integration.conditions && integration.conditions.length > 0)
  );
}

// Self-hosted installs can't reach the Novu team's inbox, so they ask for providers on GitHub.
export const GITHUB_NEW_ISSUE_URL = 'https://github.com/novuhq/novu/issues/new/choose';

/** The switch that turns on an email provider's activity tracking; Novu adds the webhook once the integration exists. */
export const ACTIVITY_TRACKING_ENABLER = 'inboundWebhookEnabled';

/** Providers set up with the guided credentials steps: where to get them, the form, and tracking where it applies. */
const GUIDED_SETUP_PROVIDERS = [
  EmailProviderIdEnum.Resend,
  EmailProviderIdEnum.Mandrill,
  EmailProviderIdEnum.SendGrid,
  EmailProviderIdEnum.Mailjet,
  EmailProviderIdEnum.SES,
  EmailProviderIdEnum.Mailgun,
  EmailProviderIdEnum.Postmark,
  EmailProviderIdEnum.EmailWebhook,
  EmailProviderIdEnum.Outlook365,
  EmailProviderIdEnum.Sendinblue,
  SmsProviderIdEnum.Twilio,
  SmsProviderIdEnum.SNS,
  SmsProviderIdEnum.GenericSms,
  PushProviderIdEnum.FCM,
  PushProviderIdEnum.APNS,
  PushProviderIdEnum.EXPO,
  PushProviderIdEnum.PushWebhook,
  PushProviderIdEnum.OneSignal,
] as const;
export type GuidedSetupProviderId = (typeof GUIDED_SETUP_PROVIDERS)[number];

export function isGuidedSetupProvider(providerId?: string): providerId is GuidedSetupProviderId {
  return GUIDED_SETUP_PROVIDERS.some((id) => id === providerId);
}

/**
 * Guided email providers whose tracking switch starts on: Novu adds or offers their delivery webhook after create.
 * Push tracking needs work in the user's app, so it starts off and nothing runs after create.
 */
export function hasGuidedActivityTracking(providerId?: string) {
  return (
    providerId === EmailProviderIdEnum.Resend ||
    providerId === EmailProviderIdEnum.SendGrid ||
    providerId === EmailProviderIdEnum.Mailgun ||
    providerId === EmailProviderIdEnum.Postmark ||
    providerId === EmailProviderIdEnum.Sendinblue
  );
}

/**
 * Guided email providers whose tracking is finished right after create: Novu adds the delivery webhook, or opens
 * the integration with the webhook URL to add by hand (always the case for SES).
 */
export function tracksDeliveryAfterCreate(providerId?: string) {
  return hasGuidedActivityTracking(providerId) || providerId === EmailProviderIdEnum.SES;
}

/** Providers whose create flow uses the setup layout: Quick setup / Manual, Advanced settings and the new footer. */
export function usesProviderSetupLayout(providerId?: string) {
  return (
    providerId === ChatProviderIdEnum.Slack ||
    providerId === ChatProviderIdEnum.Telegram ||
    providerId === ChatProviderIdEnum.MsTeams ||
    providerId === ChatProviderIdEnum.WhatsAppBusiness ||
    providerId === EmailProviderIdEnum.CustomSMTP ||
    isGuidedSetupProvider(providerId)
  );
}

/**
 * How a provider's test message reaches someone once it is connected:
 * - `self-email`: to the signed-in user's email;
 * - `own-endpoint`: a sample to the endpoint the integration posts to;
 * - `linked-chat`: to the chat app the signed-in user links first. Apps that only message people who acted first
 *   (Telegram needs Start pressed on the bot) belong here;
 * - `typed-sms` and `typed-whatsapp`: to a phone number the user types, as Novu has none of theirs. WhatsApp gets a
 *   template, which arrives without that person having messaged the business number first.
 */
export type TestSendKind = 'self-email' | 'own-endpoint' | 'linked-chat' | 'typed-sms' | 'typed-whatsapp';

/** Kinds whose test goes to a phone number the user types. */
export function isTypedPhoneTestSend(kind: TestSendKind) {
  return kind === 'typed-sms' || kind === 'typed-whatsapp';
}

const TEST_SEND_KINDS: Partial<Record<string, TestSendKind>> = {
  [EmailProviderIdEnum.Resend]: 'self-email',
  [EmailProviderIdEnum.SendGrid]: 'self-email',
  [EmailProviderIdEnum.Mailjet]: 'self-email',
  [EmailProviderIdEnum.SES]: 'self-email',
  [EmailProviderIdEnum.Mailgun]: 'self-email',
  [EmailProviderIdEnum.Postmark]: 'self-email',
  [EmailProviderIdEnum.Sendinblue]: 'self-email',
  [EmailProviderIdEnum.CustomSMTP]: 'self-email',
  [EmailProviderIdEnum.EmailWebhook]: 'own-endpoint',
  [SmsProviderIdEnum.GenericSms]: 'own-endpoint',
  [ChatProviderIdEnum.Telegram]: 'linked-chat',
  [SmsProviderIdEnum.Twilio]: 'typed-sms',
  [SmsProviderIdEnum.SNS]: 'typed-sms',
  [ChatProviderIdEnum.WhatsAppBusiness]: 'typed-whatsapp',
};

/** The test send the connect sheet offers after creating the provider's integration; none for the rest. */
export function getTestSendKind(providerId?: string): TestSendKind | undefined {
  return providerId ? TEST_SEND_KINDS[providerId] : undefined;
}

/** The test step as the setup steps announce it, before the integration exists. */
export const TEST_SEND_STEP_COPY: Record<TestSendKind, { title: string; description: string }> = {
  'self-email': {
    title: 'Send yourself a test email',
    description: 'Once the provider is connected, Novu can email you through it, so you see it work.',
  },
  'own-endpoint': {
    title: 'Send a test request',
    description: 'Once the provider is connected, Novu can send your endpoint a sample request and show its answer.',
  },
  'linked-chat': {
    title: 'Send yourself a test message',
    description: 'Once the bot is connected, start it in Telegram and Novu messages you from it.',
  },
  'typed-sms': {
    title: 'Text yourself a test',
    description: 'Once the provider is connected, enter your phone number and Novu texts it through the provider.',
  },
  'typed-whatsapp': {
    title: 'Send yourself a test message',
    description: 'Once the number is connected, enter your phone number and Novu sends it a WhatsApp template.',
  },
};

const SECURE_CREDENTIALS = [
  CredentialsKeyEnum.ApiKey,
  CredentialsKeyEnum.ApiToken,
  CredentialsKeyEnum.SecretKey,
  CredentialsKeyEnum.Token,
  CredentialsKeyEnum.Password,
  CredentialsKeyEnum.ServiceAccount,
  CredentialsKeyEnum.SigningSecret,
];

/** Secrets: masked in the form. */
export function isSecureCredential(credential: IConfigCredential) {
  return SECURE_CREDENTIALS.includes(credential.key as CredentialsKeyEnum);
}
