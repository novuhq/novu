import {
  ChatProviderIdEnum,
  CredentialsKeyEnum,
  EmailProviderIdEnum,
  type IProviderConfig,
  PushProviderIdEnum,
  SmsProviderIdEnum,
} from '@novu/shared';

type KeyPage = {
  /** The provider's page where its key is created or found. */
  url: string;
  /** The field the link sits on; by default the provider's first key-like credential. */
  credentialKey?: CredentialsKeyEnum;
  /** What the link reads; "<Provider> API keys" by default. */
  label?: string;
};

const AWS_ACCESS_KEYS_URL = 'https://console.aws.amazon.com/iam/home#/security_credentials';
const INFOBIP_API_KEYS_URL = 'https://portal.infobip.com/dev/api-keys';

export type ProviderKeyLink = { credentialKey: CredentialsKeyEnum; url: string; label: string };

/**
 * Where each provider's credentials come from: the console page its docs link, or else the docs page that says where
 * to find them. A provider with neither has no entry and shows no link.
 */
export const PROVIDER_KEY_PAGES = {
  // Email
  [EmailProviderIdEnum.SendGrid]: { url: 'https://app.sendgrid.com/settings/api_keys' },
  [EmailProviderIdEnum.Resend]: { url: 'https://resend.com/api-keys' },
  [EmailProviderIdEnum.Mailgun]: { url: 'https://app.mailgun.com/settings/api_security' },
  [EmailProviderIdEnum.Postmark]: { url: 'https://account.postmarkapp.com/servers', label: 'Postmark servers' },
  [EmailProviderIdEnum.Mailjet]: { url: 'https://app.mailjet.com/account/apikeys' },
  [EmailProviderIdEnum.Mandrill]: { url: 'https://mandrillapp.com/settings' },
  [EmailProviderIdEnum.Sendinblue]: { url: 'https://app.brevo.com/settings/keys/api', label: 'Brevo API keys' },
  [EmailProviderIdEnum.SES]: { url: AWS_ACCESS_KEYS_URL, label: 'AWS access keys' },
  [EmailProviderIdEnum.Outlook365]: { url: 'https://admin.microsoft.com/#/users', label: 'Microsoft 365 admin center' },
  [EmailProviderIdEnum.Mailtrap]: { url: 'https://mailtrap.io/settings/api-tokens', label: 'Mailtrap API tokens' },
  [EmailProviderIdEnum.MailerSend]: {
    url: 'https://www.mailersend.com/help/managing-api-tokens',
    label: 'MailerSend API tokens',
  },
  [EmailProviderIdEnum.NetCore]: {
    url: 'https://netcore.freshdesk.com/support/solutions/articles/17000139893-how-to-create-a-new-api-key-within-email-api-platform-',
  },
  [EmailProviderIdEnum.Infobip]: { url: INFOBIP_API_KEYS_URL },
  [EmailProviderIdEnum.Braze]: {
    url: 'https://www.braze.com/docs/user_guide/administer/global/workspace_settings/apis_and_identifiers',
  },
  [EmailProviderIdEnum.Anypost]: { url: 'https://anypost.com/docs/authentication' },
  [EmailProviderIdEnum.Plunk]: { url: 'https://docs.useplunk.com/guides/api-keys' },
  [EmailProviderIdEnum.SparkPost]: { url: 'https://app.sparkpost.com/account/api-keys' },

  // SMS
  [SmsProviderIdEnum.Twilio]: { url: 'https://console.twilio.com/us1/account/keys-credentials/api-keys' },
  [SmsProviderIdEnum.SNS]: { url: AWS_ACCESS_KEYS_URL, label: 'AWS access keys' },
  [SmsProviderIdEnum.BrevoSms]: { url: 'https://app.brevo.com/settings/keys/api', label: 'Brevo API keys' },
  [SmsProviderIdEnum.Nexmo]: { url: 'https://dashboard.nexmo.com/settings', label: 'Vonage API settings' },
  [SmsProviderIdEnum.Plivo]: { url: 'https://cx.plivo.com/home', label: 'Plivo console' },
  [SmsProviderIdEnum.Sms77]: { url: 'https://dashboard.seven.io/developer/api', label: 'seven.io API keys' },
  [SmsProviderIdEnum.Telnyx]: { url: 'https://portal.telnyx.com/#/app/api-keys' },
  [SmsProviderIdEnum.MessageBird]: {
    url: 'https://dashboard.messagebird.com/en/developers/access',
    label: 'MessageBird access keys',
  },
  [SmsProviderIdEnum.Firetext]: { url: 'https://www.firetext.co.uk/docs' },
  [SmsProviderIdEnum.Infobip]: { url: INFOBIP_API_KEYS_URL },
  [SmsProviderIdEnum.BurstSms]: {
    url: 'https://help.kudosity.com/s/article/44001077022-api-secret',
    label: 'Kudosity API settings',
  },
  [SmsProviderIdEnum.Clickatell]: {
    url: 'https://help.clickatell.com/clickatell-user-portal/user-portal/view-and-edit-api-integrations',
    label: 'Clickatell API integrations',
  },
  [SmsProviderIdEnum.FortySixElks]: { url: 'https://46elks.com/account', label: '46elks API credentials' },
  [SmsProviderIdEnum.Maqsam]: {
    url: 'https://support.maqsam.com/how-to-enable-api-access',
    label: 'Maqsam API credentials',
  },
  [SmsProviderIdEnum.Termii]: { url: 'https://developer.termii.com/authentication' },
  [SmsProviderIdEnum.AfricasTalking]: {
    url: 'https://help.africastalking.com/en/articles/1361037-how-do-i-generate-an-api-key',
  },
  [SmsProviderIdEnum.Sendchamp]: { url: 'https://sendchamp.readme.io/reference/authentication' },
  [SmsProviderIdEnum.Clicksend]: {
    url: 'https://dashboard.clicksend.com/#/account/subaccount',
    label: 'ClickSend API credentials',
  },
  [SmsProviderIdEnum.Simpletexting]: {
    url: 'https://app2.simpletexting.com/account/api',
    label: 'SimpleTexting API token',
  },
  [SmsProviderIdEnum.Bandwidth]: {
    url: 'https://dev.bandwidth.com/docs/account/credentials/management',
    label: 'Bandwidth API credentials',
  },
  [SmsProviderIdEnum.AzureSms]: {
    url: 'https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/create-communication-resource',
    label: 'Azure access keys',
  },
  [SmsProviderIdEnum.RingCentral]: {
    url: 'https://developers.ringcentral.com/my-account.html',
    label: 'RingCentral developer console',
  },
  [SmsProviderIdEnum.Sinch]: { url: 'https://dashboard.sinch.com/sms/api/rest', label: 'Sinch SMS API' },
  [SmsProviderIdEnum.Unifonic]: {
    url: 'https://docs.unifonic.com/docs/getting-sms-application-1',
    label: 'Unifonic applications',
  },
  [SmsProviderIdEnum.Smsmode]: {
    url: 'https://support.smsmode.com/en/base-de-connaissance/comment-utiliser-les-api-smsmode-pour-automatiser-lenvoi-de-sms-depuis-vos-applications',
  },
  [SmsProviderIdEnum.CmTelecom]: {
    url: 'https://knowledgecenter.cm.com/knowledge-center/communications-platform/sms/business-messaging-api/where-can-i-find-my-product-token',
    label: 'CM.com product token',
  },
  [SmsProviderIdEnum.RuachSms]: { url: 'https://docs.ruach.ng/' },

  // Chat
  [ChatProviderIdEnum.Slack]: { url: 'https://api.slack.com/apps', label: 'Slack apps' },
  [ChatProviderIdEnum.MsTeams]: {
    url: 'https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app',
    label: 'Azure app registrations',
  },
  [ChatProviderIdEnum.WebexMessaging]: { url: 'https://developer.webex.com/my-apps', label: 'Webex apps' },
  [ChatProviderIdEnum.GetStream]: { url: 'https://dashboard.getstream.io/' },
  [ChatProviderIdEnum.RocketChat]: {
    url: 'https://docs.rocket.chat/docs/manage-personal-access-tokens',
    label: 'Rocket.Chat access tokens',
  },
  [ChatProviderIdEnum.WhatsAppBusiness]: {
    url: 'https://business.facebook.com/settings/',
    label: 'Meta Business settings',
  },
  [ChatProviderIdEnum.Line]: { url: 'https://developers.line.biz/console/', label: 'LINE Developers console' },
  [ChatProviderIdEnum.Telegram]: { url: 'https://t.me/BotFather', label: 'BotFather' },
  [ChatProviderIdEnum.Sendblue]: { url: 'https://dashboard.sendblue.com', label: 'Sendblue dashboard' },
  [ChatProviderIdEnum.PhotonImessage]: { url: 'https://app.photon.codes/', label: 'Photon dashboard' },

  // Push
  [PushProviderIdEnum.FCM]: {
    url: 'https://console.firebase.google.com/project/_/settings/serviceaccounts/adminsdk',
    label: 'Firebase service accounts',
  },
  [PushProviderIdEnum.APNS]: {
    url: 'https://developer.apple.com/account/resources/authkeys/list',
    label: 'Apple Developer keys',
  },
  [PushProviderIdEnum.EXPO]: { url: 'https://expo.dev/settings/access-tokens', label: 'Expo access tokens' },
  [PushProviderIdEnum.OneSignal]: { url: 'https://dashboard.onesignal.com/apps', label: 'OneSignal apps' },
  [PushProviderIdEnum.Pushpad]: { url: 'https://pushpad.xyz/access_tokens', label: 'Pushpad access tokens' },
  [PushProviderIdEnum.PusherBeams]: { url: 'https://dashboard.pusher.com/beams', label: 'Pusher Beams dashboard' },
  // Keyed by provider ID; a plain string key, as Clickatell's ID is in both the email and SMS enums.
} satisfies Record<string, KeyPage>;

/** Credentials a key page is for, as opposed to settings such as a region, sender or base URL. */
const KEY_CREDENTIALS = new Set<string>([
  CredentialsKeyEnum.ApiKey,
  CredentialsKeyEnum.SecretKey,
  CredentialsKeyEnum.Token,
  CredentialsKeyEnum.ApiToken,
  CredentialsKeyEnum.AccessKey,
  CredentialsKeyEnum.AccountSid,
  CredentialsKeyEnum.ClientId,
  CredentialsKeyEnum.ApplicationId,
  CredentialsKeyEnum.InstanceId,
  CredentialsKeyEnum.ServiceAccount,
  CredentialsKeyEnum.AppSid,
  CredentialsKeyEnum.User,
  CredentialsKeyEnum.Password,
]);

/** The provider's key page and the credential field it belongs on, or null when it has none. */
export function getApiKeyLink(provider: IProviderConfig | undefined): ProviderKeyLink | null {
  const page = provider && (PROVIDER_KEY_PAGES as Record<string, KeyPage | undefined>)[provider.id];
  if (!provider || !page) return null;

  const credentialKey =
    page.credentialKey ?? provider.credentials.find((credential) => KEY_CREDENTIALS.has(credential.key))?.key;
  if (!credentialKey) return null;

  return { credentialKey, url: page.url, label: page.label ?? `${provider.displayName} API keys` };
}
