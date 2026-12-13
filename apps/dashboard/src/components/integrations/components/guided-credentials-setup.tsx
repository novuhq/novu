import {
  type ConfigConfiguration,
  CredentialsKeyEnum,
  EmailProviderIdEnum,
  type IConfigCredential,
  type IProviderConfig,
  PushProviderIdEnum,
  SmsProviderIdEnum,
} from '@novu/shared';
import { type ClipboardEvent, type ReactNode, useId, useState } from 'react';
import { type Control, type UseFormSetValue, useFormState, useWatch } from 'react-hook-form';
import { RiArrowRightSLine, RiCheckLine, RiFileCopyLine, RiInformationFill } from 'react-icons/ri';
import { SetupButton, SetupStep, SetupStepperRail } from '@/components/agents/setup-guide-primitives';
import { FormControl, FormField, FormItem } from '@/components/primitives/form/form';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { Switch } from '@/components/primitives/switch';
import { NOVU_AWS_ACCOUNT_ID } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { cn } from '@/utils/ui';
import type { IntegrationFormData } from '../types';
import { ApnsEnvironmentField, ApnsKeyPaste, ApnsKeyUpload } from './apns-key-fields';
import { AwsAccessKeyUpload, AwsRegionField } from './aws-access-key-fields';
import { BrevoAccountFields } from './brevo-account-fields';
import { CredentialSection } from './credential-section';
import { MailgunDomainFields } from './mailgun-domain-fields';
import { isLikelyAwsCredentialsBlock, parseAwsCredentials } from './parse-aws-credentials';
import { isLikelyOneSignalCredentialsBlock, parseOneSignalCredentials } from './parse-onesignal-credentials';
import { isLikelyResendCredentialsBlock, parseResendCredentials } from './parse-resend-credentials';
import { PostmarkServerFields } from './postmark-server-fields';
import { type ProviderSetupMode, SetupSegmentedControl } from './provider-setup-layout';
import { ServiceAccountPaste, ServiceAccountUpload } from './service-account-fields';
import { SigningSecretField } from './signing-secret-field';
import { CredentialsTestSend } from './test-send-step';
import { ACTIVITY_TRACKING_ENABLER, configurationToCredential, type GuidedSetupProviderId } from './utils/helpers';
import { PROVIDER_KEY_PAGES } from './utils/provider-api-key-links';
import { GeneratedWebhookSecret } from './webhook-secret-fields';

const SIGNING_KEY = 'inboundWebhookSigningKey';
/** Stands in for a choice without a value; radio items need one. */
const NO_VALUE = '__none__';

type CredentialsGuide = {
  /** A step before the source step, for what must exist first, such as the IAM policy to give Novu's user. */
  prepStep?: {
    title: string;
    description: string;
    buttonLabel: string;
    url: string;
    copyable?: { label: string; value: string };
  };
  /** Where the user gets the credentials for Novu: step 1, or step 2 after a prep step. */
  sourceStep: {
    title: string;
    /** Takes the environment's name, which the key is named after. */
    description: (keyName: string) => string;
    buttonLabel: string;
    url: string;
    /** Text the user needs in the provider, such as a permissions policy, behind a copy button. */
    copyable?: { label: string; value: string };
  };
  /** Step 2's title; "Enter your credentials" when left out. */
  credentialsTitle?: string;
  credentialsDescription: string;
  /**
   * Quick setup's step 2, for providers whose credentials come as a file: upload it instead of pasting it. The file
   * fills `fileKeys`; the guide's other fields follow it.
   */
  fileUpload?: {
    kind: 'serviceAccount' | 'apnsKey' | 'awsAccessKey';
    /** The provider has this one way to set up, without the Quick setup / Manual switch: the upload types too. */
    isOnlyMode?: boolean;
    title: string;
    description: string;
    fileKeys: CredentialsKeyEnum[];
    /** What the region list asks for while empty, for an AWS key; it says where the SES identity is otherwise. */
    regionPlaceholder?: string;
  };
  /** Step 3, for providers whose delivery webhook Novu can track. */
  tracking?: {
    description: string;
    switchLabel: string;
    switchDescription: string;
    /** Credentials only tracking needs: Quick setup shows them here once the switch is on, not in step 2. */
    quickSetupFields?: CredentialsKeyEnum[];
    /** Novu reads the webhook signing key from the provider itself, so the step doesn't ask for it. */
    fetchesSigningKey?: boolean;
    /** Novu makes up the secret the user adds as a header on the webhook (Postmark, which doesn't sign its own). */
    generatesSecretHeader?: boolean;
  };
  /**
   * For providers whose setup has Quick setup and Manual without a file: what Manual says instead. Quick setup has
   * Novu read the provider and add the webhook; Manual leaves both to the user.
   */
  manual?: Pick<CredentialsGuide, 'credentialsTitle' | 'credentialsDescription' | 'tracking'>;
  /** A secret Novu signs its calls with, which the user pastes or has Novu generate (Push and Email Webhook). */
  generatedSecret?: CredentialsKeyEnum;
  /** The field that says how Novu decodes the generated secret, which Generate writes it in (Email Webhook). */
  generatedSecretEncoding?: CredentialsKeyEnum;
  /** Credentials another field of the guide sets or shows, so they have no field of their own. */
  managedFields?: CredentialsKeyEnum[];
  /** The credential fields in the order the guide shows them; the rest follow. */
  fieldOrder?: CredentialsKeyEnum[];
  /** Placeholders and descriptions that fit this guide better than the generic ones. */
  fieldOverrides?: Partial<Record<string, Partial<IConfigCredential>>>;
  /** Short lists of choices shown as a segmented control instead of a dropdown. */
  segmentedFields?: CredentialsKeyEnum[];
  /** Fills in the fields from a pasted block, such as environment variables or a key file's contents. */
  pasted?: PastedCredentials;
  /**
   * Fields most setups leave as they are, folded under "More options" in step 2 (SMS Webhook, SendGrid's IP pool,
   * Email Webhook's secret encoding). The section opens by itself when one of them holds a value or an error.
   */
  moreOptions?: CredentialsKeyEnum[];
  /** Fields shown only while a switch credential is on, by the switch's key (SMS Webhook's token authentication). */
  shownWhen?: Partial<Record<CredentialsKeyEnum, CredentialsKeyEnum>>;
  /**
   * For SES and SNS: what the guide says once "IAM role" is the authentication method. The user creates a role that
   * trusts Novu's AWS account in place of a user with an access key, and pastes the role's ARN.
   */
  iamRole?: {
    /** The role name the guide suggests. */
    roleName: string;
    /** The policy from the prep step, which the role gets. */
    policyName: string;
    credentialsDescription: string;
  };
};

type PastedCredentials = {
  /** True for a block worth reading; a bare value is left for the field it was pasted into. */
  isBlock: (text: string) => boolean;
  parse: (text: string) => Partial<Record<string, string>>;
  /** The fields a block can fill, in the order they are named back to the user. */
  labels: Partial<Record<CredentialsKeyEnum, string>>;
};

const RESEND_PASTED: PastedCredentials = {
  isBlock: isLikelyResendCredentialsBlock,
  parse: parseResendCredentials,
  labels: {
    [CredentialsKeyEnum.ApiKey]: 'API Key',
    [CredentialsKeyEnum.From]: 'From email address',
    [CredentialsKeyEnum.SenderName]: 'Sender name',
  },
};

const AWS_PASTED: PastedCredentials = {
  isBlock: isLikelyAwsCredentialsBlock,
  parse: parseAwsCredentials,
  labels: {
    [CredentialsKeyEnum.ApiKey]: 'Access key ID',
    [CredentialsKeyEnum.SecretKey]: 'Secret access key',
    [CredentialsKeyEnum.Region]: 'Region',
  },
};

const ONESIGNAL_PASTED: PastedCredentials = {
  isBlock: isLikelyOneSignalCredentialsBlock,
  parse: parseOneSignalCredentials,
  labels: {
    [CredentialsKeyEnum.ApplicationId]: 'App ID',
    [CredentialsKeyEnum.ApiKey]: 'App API key',
  },
};

/**
 * What the IAM user Novu texts with may do: publish through SNS, which a text to a phone number needs on "*", and
 * read what makes SNS drop a text it accepted: the SMS sandbox, its verified numbers and opt-outs. The test send
 * checks those first.
 */
const SNS_SEND_POLICY = JSON.stringify(
  {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: [
          'sns:Publish',
          'sns:GetSMSSandboxAccountStatus',
          'sns:ListSMSSandboxPhoneNumbers',
          'sns:CheckIfPhoneNumberIsOptedOut',
        ],
        Resource: '*',
      },
    ],
  },
  null,
  2
);

/** What the IAM user Novu sends with may do: send email, and nothing else in the account. */
const SES_SEND_POLICY = JSON.stringify(
  {
    Version: '2012-10-17',
    Statement: [{ Effect: 'Allow', Action: ['ses:SendEmail', 'ses:SendRawEmail'], Resource: '*' }],
  },
  null,
  2
);

/**
 * Who may assume the role: Novu's AWS account, and only when it names this organization. The external ID is what
 * stops another Novu organization from using the role by pasting its ARN.
 */
function awsTrustPolicy(organizationId: string): string {
  return JSON.stringify(
    {
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: { AWS: `arn:aws:iam::${NOVU_AWS_ACCOUNT_ID}:root` },
          Action: 'sts:AssumeRole',
          Condition: { StringEquals: { 'sts:ExternalId': organizationId } },
        },
      ],
    },
    null,
    2
  );
}

/** The guide with its IAM role steps in place of the IAM user and access key ones. */
function withIamRole(guide: CredentialsGuide, organizationId: string): CredentialsGuide {
  const { iamRole } = guide;
  if (!iamRole) return guide;

  return {
    ...guide,
    sourceStep: {
      title: 'Create an IAM role for Novu',
      description: () =>
        `Create a role, choose Custom trust policy and paste the trust policy: it lets only Novu assume the role, and only for your organization. Attach “${iamRole.policyName}”, name the role “${iamRole.roleName}”, then copy its ARN.`,
      buttonLabel: 'Open IAM roles',
      url: 'https://console.aws.amazon.com/iam/home#/roles/create',
      copyable: { label: 'Copy trust policy', value: awsTrustPolicy(organizationId) },
    },
    credentialsTitle: 'Add the role',
    credentialsDescription: iamRole.credentialsDescription,
    fileUpload: undefined,
    pasted: undefined,
    fieldOrder: [
      CredentialsKeyEnum.AuthMethod,
      CredentialsKeyEnum.RoleArn,
      ...(guide.fieldOrder ?? []).filter(
        (key) => key !== CredentialsKeyEnum.ApiKey && key !== CredentialsKeyEnum.SecretKey
      ),
    ],
  };
}

/** IAM user names take no spaces or dashes other than the hyphen, so "Novu – Development" is "Novu-Development". */
function toIamName(keyName: string): string {
  return keyName.replace(/[^A-Za-z0-9+=,.@_]+/g, '-');
}

/**
 * The AWS guides create the policy first, so the create-user wizard can attach it: the wizard attaches only existing
 * policies, not inline ones. One policy serves the user of every environment.
 */
function awsPolicyGuide({
  service,
  policyName,
  access,
  policy,
}: {
  service: string;
  policyName: string;
  access: string;
  policy: string;
}): Pick<CredentialsGuide, 'prepStep' | 'sourceStep'> {
  return {
    prepStep: {
      title: `Create a ${access} policy`,
      description: `In IAM, create a policy, switch the editor to JSON and paste the ${access} policy. Name it “${policyName}”. It lets Novu use ${service} and nothing else in your account. Made it already for another environment? Skip this step.`,
      buttonLabel: 'Open IAM policies',
      url: 'https://console.aws.amazon.com/iam/home#/policies/create',
      copyable: { label: `Copy ${access} policy`, value: policy },
    },
    sourceStep: {
      title: 'Create an IAM user for Novu',
      description: (keyName) =>
        `Create a user named “${toIamName(keyName)}”. Under Set permissions, choose Attach policies directly and select “${policyName}”. Then, on the user’s Security credentials tab, create an access key for an application running outside AWS and download the .csv file.`,
      buttonLabel: 'Open IAM users',
      url: 'https://console.aws.amazon.com/iam/home#/users/create',
    },
  };
}

const SENDER_OVERRIDES: Partial<Record<string, Partial<IConfigCredential>>> = {
  [CredentialsKeyEnum.From]: { placeholder: 'hello@acme.com', description: undefined },
  [CredentialsKeyEnum.SenderName]: { placeholder: 'Acme', description: undefined },
};

const PUSH_TRACKING: CredentialsGuide['tracking'] = {
  description:
    'Every push carries __nvMessageId. After you connect, send delivered and opened events from your app with the Environment ID and Integration ID shown on the integration, and they show in the Activity Feed.',
  switchLabel: 'Push Activity Tracking',
  switchDescription: 'Receive push events to track delivery and opens.',
};

function dedicatedApiKeyStep(providerName: string, keyAccess: string, url: string): CredentialsGuide['sourceStep'] {
  return {
    title: 'Create a dedicated API key for Novu',
    description: (keyName) =>
      `Name it “${keyName}” and give it ${keyAccess} access only. A separate key can be rotated or revoked without touching your app.`,
    buttonLabel: `Open ${providerName} API keys`,
    url,
  };
}

const GUIDES: Record<GuidedSetupProviderId, CredentialsGuide> = {
  [EmailProviderIdEnum.Resend]: {
    sourceStep: dedicatedApiKeyStep('Resend', 'Sending', PROVIDER_KEY_PAGES[EmailProviderIdEnum.Resend].url),
    credentialsDescription: 'The From address must use a domain you’ve verified in Resend.',
    tracking: {
      description:
        'After you connect, Novu gives you a webhook URL to add in Resend. Delivered, opened, clicked and bounced then show in the Activity Feed.',
      switchLabel: 'Email Activity Tracking',
      switchDescription: 'Shows delivery events sent by the provider’s webhook.',
    },
    fieldOverrides: SENDER_OVERRIDES,
    pasted: RESEND_PASTED,
  },
  [EmailProviderIdEnum.SendGrid]: {
    sourceStep: dedicatedApiKeyStep('SendGrid', 'Mail Send', PROVIDER_KEY_PAGES[EmailProviderIdEnum.SendGrid].url),
    credentialsDescription: 'Use EU only if your SendGrid account is on the EU region.',
    tracking: {
      description:
        'After you connect, Novu adds the delivery webhook in SendGrid with your API key. Delivered, opened, clicked and bounced then show in the Activity Feed. If the key can’t, you get a URL to paste.',
      switchLabel: 'Email Activity Tracking',
      switchDescription: 'Novu sets up the provider’s delivery webhook for you.',
    },
    fieldOrder: [
      CredentialsKeyEnum.ApiKey,
      CredentialsKeyEnum.From,
      CredentialsKeyEnum.SenderName,
      CredentialsKeyEnum.Region,
      CredentialsKeyEnum.IpPoolName,
    ],
    fieldOverrides: {
      ...SENDER_OVERRIDES,
      [CredentialsKeyEnum.IpPoolName]: { placeholder: 'transactional' },
    },
    segmentedFields: [CredentialsKeyEnum.Region],
    // Region stays in view: an EU account's key is refused on Global.
    moreOptions: [CredentialsKeyEnum.IpPoolName],
  },
  [EmailProviderIdEnum.Mailgun]: {
    sourceStep: {
      title: 'Create an API key for Novu',
      description: (keyName) =>
        `In Mailgun, open API Security and create an API key named “${keyName}”. An account key lets Novu list your domains and set up delivery tracking; a domain’s sending key can only send.`,
      buttonLabel: 'Open Mailgun API keys',
      url: PROVIDER_KEY_PAGES[EmailProviderIdEnum.Mailgun].url,
    },
    credentialsDescription:
      'Paste the key and pick the domain to send from. The From address should be on that domain.',
    tracking: {
      description:
        'After you connect, Novu adds the delivery webhooks in Mailgun with your API key and reads the signing key. Delivered, opened, clicked and bounced then show in the Activity Feed. If the key can’t, you get a URL to paste.',
      switchLabel: 'Email Activity Tracking',
      switchDescription: 'Novu sets up the provider’s delivery webhooks for you.',
      fetchesSigningKey: true,
    },
    fieldOrder: [
      CredentialsKeyEnum.ApiKey,
      CredentialsKeyEnum.Domain,
      CredentialsKeyEnum.From,
      CredentialsKeyEnum.SenderName,
    ],
    fieldOverrides: SENDER_OVERRIDES,
    // The domain field sets the base URL from the domain's region and holds the API user.
    managedFields: [CredentialsKeyEnum.BaseUrl, CredentialsKeyEnum.User],
  },
  [EmailProviderIdEnum.SES]: {
    ...awsPolicyGuide({ service: 'SES', policyName: 'Novu-SES-Send', access: 'send-only', policy: SES_SEND_POLICY }),
    credentialsDescription: 'The From address must be an identity verified in SES in the region you choose.',
    fileUpload: {
      kind: 'awsAccessKey',
      isOnlyMode: true,
      title: 'Add the access key',
      description:
        'Drop the .csv file AWS downloaded; Novu reads it in your browser. The From address must be an identity verified in SES in the region you choose. A new SES account is in the sandbox and sends only to verified addresses.',
      fileKeys: [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.SecretKey],
    },
    tracking: {
      description:
        'SES reports delivery through a configuration set and an SNS topic. After you connect, Novu gives you a webhook URL to subscribe the topic to. Delivered, opened, clicked and bounced then show in the Activity Feed.',
      switchLabel: 'Email Activity Tracking',
      switchDescription: 'Shows delivery events sent through your SNS topic.',
      quickSetupFields: [CredentialsKeyEnum.ConfigurationSetName],
    },
    fieldOrder: [
      CredentialsKeyEnum.ApiKey,
      CredentialsKeyEnum.SecretKey,
      CredentialsKeyEnum.Region,
      CredentialsKeyEnum.From,
      CredentialsKeyEnum.SenderName,
      CredentialsKeyEnum.ConfigurationSetName,
    ],
    fieldOverrides: {
      ...SENDER_OVERRIDES,
      [CredentialsKeyEnum.ApiKey]: { placeholder: 'AKIA…' },
      [CredentialsKeyEnum.Region]: { placeholder: 'us-east-1' },
      [CredentialsKeyEnum.ConfigurationSetName]: { placeholder: 'novu-tracking' },
      [CredentialsKeyEnum.RoleArn]: { placeholder: 'arn:aws:iam::123456789012:role/Novu-SES', description: undefined },
    },
    pasted: AWS_PASTED,
    segmentedFields: [CredentialsKeyEnum.AuthMethod],
    iamRole: {
      roleName: 'Novu-SES',
      policyName: 'Novu-SES-Send',
      credentialsDescription:
        'Paste the role’s ARN. The From address must be an identity verified in SES in the region you choose. A new SES account is in the sandbox and sends only to verified addresses.',
    },
  },
  [EmailProviderIdEnum.Postmark]: {
    sourceStep: {
      title: 'Copy a Server API token',
      description: () =>
        'Open the server you send transactional email from, then API Tokens. A server holds up to three tokens, so generate one for Novu to rotate on its own. An Account API token can’t send.',
      buttonLabel: 'Open Postmark servers',
      url: PROVIDER_KEY_PAGES[EmailProviderIdEnum.Postmark].url,
    },
    credentialsTitle: 'Paste the token',
    credentialsDescription:
      'Novu checks the token with Postmark and offers the addresses the server already sends from.',
    tracking: {
      description:
        'After you connect, Novu adds the delivery webhook to the server with your token, with a secret header it checks on every event. Delivered, opened, clicked and bounced then show in the Activity Feed. If the token can’t, you get a URL to paste.',
      switchLabel: 'Email Activity Tracking',
      switchDescription: 'Novu sets up the provider’s delivery webhook for you.',
      fetchesSigningKey: true,
    },
    manual: {
      credentialsDescription:
        'The From address must be a sender signature or on a domain verified in Postmark, under Sender Signatures.',
      tracking: {
        description:
          'After you connect, the integration shows Novu’s webhook URL. In Postmark, open the server’s transactional stream, then Webhooks, and add the URL with the events to track.',
        switchLabel: 'Email Activity Tracking',
        switchDescription: 'Shows delivery events sent by the provider’s webhook.',
        generatesSecretHeader: true,
      },
    },
    fieldOrder: [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.From, CredentialsKeyEnum.SenderName],
    fieldOverrides: {
      ...SENDER_OVERRIDES,
      [CredentialsKeyEnum.ApiKey]: {
        displayName: 'Server API token',
        placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      },
    },
  },
  [EmailProviderIdEnum.Mailjet]: {
    sourceStep: {
      title: 'Copy your API key and secret',
      description: () =>
        'In Mailjet, open Account settings, then API key management, and copy the API key and its Secret key.',
      buttonLabel: 'Open Mailjet API keys',
      url: PROVIDER_KEY_PAGES[EmailProviderIdEnum.Mailjet].url,
    },
    credentialsTitle: 'Paste the API key and secret',
    credentialsDescription: 'The From address must be a sender or domain you’ve validated in Mailjet.',
    fieldOrder: [
      CredentialsKeyEnum.ApiKey,
      CredentialsKeyEnum.SecretKey,
      CredentialsKeyEnum.From,
      CredentialsKeyEnum.SenderName,
    ],
    fieldOverrides: {
      ...SENDER_OVERRIDES,
      [CredentialsKeyEnum.SecretKey]: { displayName: 'Secret key' },
    },
  },
  [EmailProviderIdEnum.Mandrill]: {
    sourceStep: {
      title: 'Create an API key for Novu',
      description: (keyName) =>
        `In Mandrill, open Settings, then SMTP & API Info, and add an API key with the description “${keyName}”. Leave test mode off: a test key accepts messages but never delivers them.`,
      buttonLabel: 'Open Mandrill settings',
      url: PROVIDER_KEY_PAGES[EmailProviderIdEnum.Mandrill].url,
    },
    credentialsTitle: 'Paste the API key',
    credentialsDescription:
      'The From address must be on a sending domain you’ve verified in Mandrill, under Settings and Domains.',
    fieldOrder: [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.From, CredentialsKeyEnum.SenderName],
    fieldOverrides: SENDER_OVERRIDES,
  },
  [EmailProviderIdEnum.Sendinblue]: {
    sourceStep: {
      title: 'Create an API key for Novu',
      description: (keyName) =>
        `In Brevo, open SMTP & API, then API keys, and generate a key named “${keyName}”. Use an API key, not an SMTP key. A separate key can be revoked without touching your app.`,
      buttonLabel: 'Open Brevo API keys',
      url: PROVIDER_KEY_PAGES[EmailProviderIdEnum.Sendinblue].url,
    },
    credentialsTitle: 'Paste the API key',
    credentialsDescription: 'Novu checks the key with Brevo and offers the account’s active senders.',
    tracking: {
      description:
        'After you connect, Novu adds a transactional webhook in Brevo with your API key, with a token it checks on every event. Delivered, opened, clicked and bounced then show in the Activity Feed. If the key can’t, you get a URL to paste.',
      switchLabel: 'Email Activity Tracking',
      switchDescription: 'Novu sets up the provider’s delivery webhook for you.',
      fetchesSigningKey: true,
    },
    fieldOrder: [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.From, CredentialsKeyEnum.SenderName],
    fieldOverrides: {
      ...SENDER_OVERRIDES,
      [CredentialsKeyEnum.ApiKey]: { placeholder: 'xkeysib-…' },
    },
  },
  [EmailProviderIdEnum.Outlook365]: {
    sourceStep: {
      title: 'Turn on Authenticated SMTP for the mailbox',
      description: () =>
        'In the Microsoft 365 admin center, open Active users and pick the mailbox Novu sends from. Under Mail, choose Manage email apps and check Authenticated SMTP. In the Exchange admin center, SMTP AUTH must also stay on for the organization.',
      buttonLabel: 'Open Microsoft 365 admin center',
      url: PROVIDER_KEY_PAGES[EmailProviderIdEnum.Outlook365].url,
    },
    credentialsTitle: 'Sign in as the mailbox',
    credentialsDescription:
      'Novu signs in to smtp.office365.com as the From address, so use that mailbox’s password, or an app password if it has MFA. Microsoft turns password sign-in for SMTP off by default at the end of December 2026; an admin can turn it back on until Microsoft removes it for good.',
    fieldOrder: [CredentialsKeyEnum.From, CredentialsKeyEnum.Password, CredentialsKeyEnum.SenderName],
    fieldOverrides: {
      ...SENDER_OVERRIDES,
      [CredentialsKeyEnum.From]: {
        displayName: 'Mailbox address',
        placeholder: 'notifications@acme.com',
        description: undefined,
      },
    },
  },
  [EmailProviderIdEnum.EmailWebhook]: {
    sourceStep: {
      title: 'Set up an endpoint for Novu',
      description: () =>
        'Instead of sending through a provider, Novu POSTs each email to your endpoint as JSON, with the recipient, sender, subject, HTML and text, signed in the X-Novu-Signature header. Your server delivers it and answers 2xx; Novu retries a failed call.',
      buttonLabel: 'Open the guide',
      url: 'https://docs.novu.co/platform/integrations/email/webhook',
    },
    credentialsTitle: 'Enter the endpoint and sender',
    credentialsDescription:
      'Novu signs every call with the secret: an HMAC-SHA256 of the raw body, in hex. Keep a copy on your server to check that a call came from Novu. For a binary key, such as one held in AWS KMS, set its encoding under More options.',
    generatedSecret: CredentialsKeyEnum.SecretKey,
    generatedSecretEncoding: CredentialsKeyEnum.HmacSecretKeyEncoding,
    fieldOrder: [
      CredentialsKeyEnum.WebhookUrl,
      CredentialsKeyEnum.HmacSecretKeyEncoding,
      CredentialsKeyEnum.SecretKey,
      CredentialsKeyEnum.From,
      CredentialsKeyEnum.SenderName,
    ],
    fieldOverrides: {
      ...SENDER_OVERRIDES,
      [CredentialsKeyEnum.WebhookUrl]: {
        displayName: 'Endpoint URL',
        placeholder: 'https://api.acme.com/novu/email',
        description: undefined,
      },
      [CredentialsKeyEnum.SecretKey]: { displayName: 'Signing secret', description: undefined },
      [CredentialsKeyEnum.HmacSecretKeyEncoding]: { displayName: 'Secret encoding', description: undefined },
    },
    segmentedFields: [CredentialsKeyEnum.HmacSecretKeyEncoding],
    moreOptions: [CredentialsKeyEnum.HmacSecretKeyEncoding],
  },
  [SmsProviderIdEnum.GenericSms]: {
    sourceStep: {
      title: 'Set up an endpoint for Novu',
      description: () =>
        'Instead of sending through a provider, Novu POSTs each text to your endpoint as JSON, with to, content and sender, and your API key in a header you name. Your server sends the text and answers 2xx with the message ID.',
      buttonLabel: 'Open the guide',
      url: 'https://docs.novu.co/platform/integrations/sms/sms-webhook',
    },
    credentialsTitle: 'Enter the endpoint',
    credentialsDescription:
      'The endpoint must be reachable from the internet. Novu sends From as the sender unless a step sets its own.',
    fieldOrder: [
      CredentialsKeyEnum.BaseUrl,
      CredentialsKeyEnum.ApiKeyRequestHeader,
      CredentialsKeyEnum.ApiKey,
      CredentialsKeyEnum.From,
      CredentialsKeyEnum.SecretKeyRequestHeader,
      CredentialsKeyEnum.SecretKey,
      CredentialsKeyEnum.IdPath,
      CredentialsKeyEnum.DatePath,
      CredentialsKeyEnum.AuthenticateByToken,
      CredentialsKeyEnum.Domain,
      CredentialsKeyEnum.AuthenticationTokenKey,
    ],
    fieldOverrides: {
      [CredentialsKeyEnum.BaseUrl]: { displayName: 'Endpoint URL', placeholder: 'https://api.acme.com/novu/sms' },
      [CredentialsKeyEnum.ApiKeyRequestHeader]: {
        displayName: 'API key header',
        placeholder: 'X-API-Key',
        description: undefined,
      },
      [CredentialsKeyEnum.ApiKey]: { displayName: 'API key', description: undefined },
      [CredentialsKeyEnum.From]: { placeholder: '+1 415 555 0132 or Acme' },
      [CredentialsKeyEnum.SecretKeyRequestHeader]: {
        displayName: 'Secret header',
        placeholder: 'X-API-Secret',
        description: 'A second header Novu sends with the secret, for endpoints that check a key and a secret.',
      },
      [CredentialsKeyEnum.SecretKey]: { displayName: 'Secret', description: undefined },
      [CredentialsKeyEnum.IdPath]: {
        displayName: 'Message ID path',
        placeholder: 'id',
        description: 'Where the message ID is in your endpoint’s JSON response, such as data.id. Empty reads id.',
        // The provider reads `id` when the path is empty, so the setup doesn't make every endpoint set it.
        required: false,
      },
      [CredentialsKeyEnum.DatePath]: {
        displayName: 'Date path',
        placeholder: 'date',
        description: 'Where the send date is in the response, such as data.date. Novu uses the time it sent otherwise.',
      },
      [CredentialsKeyEnum.AuthenticateByToken]: {
        displayName: 'Authenticate with a token',
        description:
          'Novu first POSTs your API key headers to an auth URL, then sends the text with only the token it returns.',
      },
      [CredentialsKeyEnum.Domain]: {
        displayName: 'Auth URL',
        placeholder: 'https://api.acme.com/auth/token',
        description: undefined,
        // Required only while shown: a field the switch hides isn't mounted, so it isn't validated.
        required: true,
        tooltip: undefined,
      },
      [CredentialsKeyEnum.AuthenticationTokenKey]: {
        displayName: 'Token header',
        placeholder: 'X-Auth-Token',
        required: true,
        description: 'Novu reads the token from data.<this name> in the auth response and sends it in this header.',
      },
    },
    moreOptions: [
      CredentialsKeyEnum.SecretKeyRequestHeader,
      CredentialsKeyEnum.SecretKey,
      CredentialsKeyEnum.IdPath,
      CredentialsKeyEnum.DatePath,
      CredentialsKeyEnum.AuthenticateByToken,
      CredentialsKeyEnum.Domain,
      CredentialsKeyEnum.AuthenticationTokenKey,
    ],
    shownWhen: {
      [CredentialsKeyEnum.Domain]: CredentialsKeyEnum.AuthenticateByToken,
      [CredentialsKeyEnum.AuthenticationTokenKey]: CredentialsKeyEnum.AuthenticateByToken,
    },
  },
  [SmsProviderIdEnum.SNS]: {
    ...awsPolicyGuide({
      service: 'SNS',
      policyName: 'Novu-SNS-Publish',
      access: 'text-messaging',
      policy: SNS_SEND_POLICY,
    }),
    credentialsDescription: 'Choose the region you send text messages from.',
    fileUpload: {
      kind: 'awsAccessKey',
      isOnlyMode: true,
      title: 'Add the access key',
      description:
        'Drop the .csv file AWS downloaded; Novu reads it in your browser. A new account is in the SMS sandbox: it texts only verified numbers, under a USD 1 monthly spend limit, until you request production access in the region you choose.',
      fileKeys: [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.SecretKey],
      regionPlaceholder: 'Where you send text messages from',
    },
    fieldOrder: [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.SecretKey, CredentialsKeyEnum.Region],
    fieldOverrides: {
      [CredentialsKeyEnum.ApiKey]: { placeholder: 'AKIA…' },
      [CredentialsKeyEnum.Region]: { displayName: 'Region', placeholder: 'us-east-1' },
      [CredentialsKeyEnum.RoleArn]: { placeholder: 'arn:aws:iam::123456789012:role/Novu-SNS', description: undefined },
    },
    pasted: AWS_PASTED,
    segmentedFields: [CredentialsKeyEnum.AuthMethod],
    iamRole: {
      roleName: 'Novu-SNS',
      policyName: 'Novu-SNS-Publish',
      credentialsDescription:
        'Paste the role’s ARN and choose the region you send text messages from. A new account is in the SMS sandbox: it texts only verified numbers, under a USD 1 monthly spend limit, until you request production access in that region.',
    },
  },
  [SmsProviderIdEnum.Twilio]: {
    sourceStep: {
      title: 'Copy your credentials from Twilio',
      description: (keyName) =>
        `Create an API key named “${keyName}” in the Twilio Console instead of reusing your Auth token. Use an SMS-capable number as From.`,
      buttonLabel: 'Open Twilio Console',
      url: PROVIDER_KEY_PAGES[SmsProviderIdEnum.Twilio].url,
    },
    credentialsDescription: 'Choose API key as the method, then paste the API key SID and secret you created for Novu.',
    fieldOverrides: {
      [CredentialsKeyEnum.AccountSid]: { placeholder: 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
      [CredentialsKeyEnum.AuthMethod]: { description: undefined },
      // The region keeps its hint: EU accounts need credentials created in that region.
      [CredentialsKeyEnum.From]: { placeholder: '+1 415 555 0132' },
    },
    segmentedFields: [CredentialsKeyEnum.AuthMethod],
  },
  [PushProviderIdEnum.FCM]: {
    sourceStep: {
      title: 'Generate a private key in Firebase',
      description: () =>
        'In Project settings, open Service accounts and click Generate new private key. A JSON file downloads.',
      buttonLabel: 'Open Firebase console',
      url: PROVIDER_KEY_PAGES[PushProviderIdEnum.FCM].url,
    },
    credentialsTitle: 'Paste the service account JSON',
    credentialsDescription: 'Paste the entire file, including the private key.',
    fileUpload: {
      kind: 'serviceAccount',
      title: 'Upload the JSON file',
      description: 'Drop the file here. Novu reads the project from it.',
      fileKeys: [CredentialsKeyEnum.ServiceAccount],
    },
    tracking: PUSH_TRACKING,
  },
  [PushProviderIdEnum.APNS]: {
    sourceStep: {
      title: 'Create an APNs auth key',
      description: () =>
        'In Apple Developer, open Keys and create a key with Apple Push Notifications service. Apple lets you download it once.',
      buttonLabel: 'Open Apple Developer',
      url: PROVIDER_KEY_PAGES[PushProviderIdEnum.APNS].url,
    },
    credentialsDescription: 'Paste the contents of the .p8 file, including the BEGIN and END lines.',
    fileUpload: {
      kind: 'apnsKey',
      title: 'Upload the .p8 key',
      description: 'Novu reads the Key ID from the file name. Add your Team ID and the app’s Bundle ID.',
      fileKeys: [CredentialsKeyEnum.SecretKey, CredentialsKeyEnum.ApiKey],
    },
    tracking: PUSH_TRACKING,
    fieldOrder: [
      CredentialsKeyEnum.SecretKey,
      CredentialsKeyEnum.ApiKey,
      CredentialsKeyEnum.ProjectName,
      CredentialsKeyEnum.ApplicationId,
      CredentialsKeyEnum.Secure,
    ],
    fieldOverrides: {
      [CredentialsKeyEnum.ApiKey]: { placeholder: '7KQ2M4X9PL' },
      [CredentialsKeyEnum.ProjectName]: { placeholder: 'A1B2C3D4E5' },
      [CredentialsKeyEnum.ApplicationId]: { placeholder: 'com.acme.app' },
      [CredentialsKeyEnum.Secure]: { displayName: 'Environment' },
    },
  },
  [PushProviderIdEnum.PushWebhook]: {
    sourceStep: {
      title: 'Set up an endpoint for Novu',
      description: () =>
        'Novu POSTs every push step to your endpoint as JSON, with the subscriber, the step and the message, signed in the X-Novu-Signature header. Your server sends the push on and answers 2xx, with an id to record.',
      buttonLabel: 'Open the guide',
      url: 'https://docs.novu.co/platform/integrations/push/push-webhook',
    },
    credentialsTitle: 'Enter the endpoint',
    credentialsDescription:
      'Novu signs every call with the secret: an HMAC-SHA256 of the raw body, in hex. Keep a copy on your server to check that a call came from Novu.',
    tracking: PUSH_TRACKING,
    generatedSecret: CredentialsKeyEnum.SecretKey,
    fieldOrder: [CredentialsKeyEnum.WebhookUrl, CredentialsKeyEnum.SecretKey],
    fieldOverrides: {
      [CredentialsKeyEnum.WebhookUrl]: {
        displayName: 'Endpoint URL',
        placeholder: 'https://api.acme.com/novu/push',
        description: undefined,
      },
      [CredentialsKeyEnum.SecretKey]: { displayName: 'Signing secret', description: undefined },
    },
  },
  [PushProviderIdEnum.EXPO]: {
    sourceStep: {
      title: 'Create an access token for Novu',
      description: (keyName) =>
        `In your Expo account’s access tokens, create a token named “${keyName}”. A separate token can be revoked without touching your builds.`,
      buttonLabel: 'Open Expo access tokens',
      url: PROVIDER_KEY_PAGES[PushProviderIdEnum.EXPO].url,
    },
    credentialsTitle: 'Paste the access token',
    credentialsDescription:
      'Novu sends it with every push. To have Expo refuse pushes sent without a token, turn on enhanced push security on the same page.',
    tracking: PUSH_TRACKING,
  },
  [PushProviderIdEnum.OneSignal]: {
    sourceStep: {
      title: 'Create an App API key for Novu',
      description: (keyName) =>
        `Open your app in OneSignal, then Settings and Keys & IDs. Copy the App ID and add an App API key named “${keyName}”. OneSignal shows the key once, and an Organization API key can’t send.`,
      buttonLabel: 'Open OneSignal apps',
      url: PROVIDER_KEY_PAGES[PushProviderIdEnum.OneSignal].url,
    },
    credentialsTitle: 'Paste the App ID and key',
    credentialsDescription:
      'Player ID sends to the player IDs in each subscriber’s deviceTokens. Pick External ID when your app calls OneSignal.login with the subscriber’s ID: their deviceTokens then hold that external ID.',
    tracking: PUSH_TRACKING,
    fieldOrder: [CredentialsKeyEnum.ApplicationId, CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.ApiVersion],
    fieldOverrides: {
      [CredentialsKeyEnum.ApplicationId]: {
        displayName: 'App ID',
        placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
      },
      [CredentialsKeyEnum.ApiKey]: { displayName: 'App API key', placeholder: 'os_v2_app_…' },
      // Unset sends with the player model, as the integration always has, so that choice shows until one is made.
      [CredentialsKeyEnum.ApiVersion]: {
        displayName: 'Send to',
        description: undefined,
        value: 'playerModel',
        dropdown: [
          { name: 'Player ID', value: 'playerModel' },
          { name: 'External ID', value: 'externalId' },
        ],
      },
    },
    segmentedFields: [CredentialsKeyEnum.ApiVersion],
    pasted: ONESIGNAL_PASTED,
  },
};

/**
 * The From address for providers whose key Novu looks up: what the key belongs to and the senders it may send
 * from. A provider's Manual setup, where it has one (Postmark), types the address instead.
 */
const SENDER_LOOKUP_FIELDS: Partial<Record<GuidedSetupProviderId, typeof PostmarkServerFields>> = {
  [EmailProviderIdEnum.Postmark]: PostmarkServerFields,
  [EmailProviderIdEnum.Sendinblue]: BrevoAccountFields,
};

/**
 * The From address lookup for this setup, if any. Only a provider with its own Manual setup types the address there:
 * the settings form resolves a provider without the Quick setup / Manual switch to "manual" too, and Brevo's one
 * setup still looks the key up.
 */
function getSenderLookupFields(providerId: GuidedSetupProviderId, setupMode?: ProviderSetupMode) {
  const isTypedAddress = !!GUIDES[providerId].manual && setupMode === 'manual';

  return isTypedAddress ? undefined : SENDER_LOOKUP_FIELDS[providerId];
}

/** The provider's guide, with what Manual says instead where its setup has Quick setup and Manual. */
function resolveGuide(providerId: GuidedSetupProviderId, setupMode?: ProviderSetupMode): CredentialsGuide {
  const guide = GUIDES[providerId];

  return guide.manual && setupMode === 'manual' ? { ...guide, ...guide.manual } : guide;
}

function formatList(items: string[]): string {
  if (items.length <= 1) return items.join('');

  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function orderCredentials(credentials: IConfigCredential[], order?: CredentialsKeyEnum[]) {
  if (!order) return credentials;

  const rank = (key: string) => {
    const index = order.indexOf(key as CredentialsKeyEnum);

    return index === -1 ? order.length : index;
  };

  return [...credentials].sort((a, b) => rank(a.key) - rank(b.key));
}

/**
 * The guide for the provider as the form stands: SES and SNS swap their IAM user and access key steps for the IAM
 * role ones once that method is chosen. Both list AWS regions to pick from, in either method.
 */
function useGuide(
  providerId: GuidedSetupProviderId,
  setupMode: ProviderSetupMode | undefined,
  control: Control<IntegrationFormData>
) {
  const authMethod = useWatch({ control, name: `credentials.${CredentialsKeyEnum.AuthMethod}` });
  const { currentOrganization } = useAuth();
  const baseGuide = resolveGuide(providerId, setupMode);
  const isIamRole = !!baseGuide.iamRole && authMethod === 'iamRole';
  const guide = isIamRole ? withIamRole(baseGuide, currentOrganization?._id ?? '') : baseGuide;
  const isAwsKeyUpload = baseGuide.fileUpload?.kind === 'awsAccessKey';

  return {
    guide,
    isIamRole,
    regionPlaceholder: {
      text: baseGuide.fileUpload?.regionPlaceholder,
      isListed: (isQuickSetup: boolean) => isIamRole || (isQuickSetup && isAwsKeyUpload),
    },
  };
}

/** The choice between ways to authenticate, for the guides that have one to lead their credentials step with. */
function findMethodChoices(guide: CredentialsGuide, credentials: IConfigCredential[]): IConfigCredential[] {
  if (!guide.iamRole) return [];

  return credentials.filter((credential) => credential.key === CredentialsKeyEnum.AuthMethod);
}

type GuidedCredentialsSetupProps = {
  providerId: GuidedSetupProviderId;
  provider: IProviderConfig;
  credentials: IConfigCredential[];
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  /** The environment the integration is created in, which names the API key. */
  environmentName?: string;
  /** False hides the tracking step. */
  isTrackingAvailable: boolean;
  isTrackingEnabled: boolean;
  /** For providers with Quick setup / Manual: Quick setup takes a file where Manual takes the pasted text. */
  setupMode?: ProviderSetupMode;
  isReadOnly?: boolean;
};

/**
 * Setup for a provider that connects with credentials: get them for Novu in the provider, enter them, and, where
 * Novu can track delivery, choose whether to through the provider's webhook once the integration is created.
 */
export function GuidedCredentialsSetup({
  providerId,
  provider,
  credentials,
  control,
  setValue,
  environmentName,
  isTrackingAvailable,
  isTrackingEnabled,
  setupMode,
  isReadOnly,
}: GuidedCredentialsSetupProps) {
  const { guide, isIamRole, regionPlaceholder } = useGuide(providerId, setupMode, control);
  const { pasted } = guide;
  const [foundFields, setFoundFields] = useState<CredentialsKeyEnum[]>([]);

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (isReadOnly || !pasted) return;

    const text = event.clipboardData.getData('text/plain');
    if (!pasted.isBlock(text)) return;

    const parsed = pasted.parse(text);
    const found = Object.values(CredentialsKeyEnum).filter(
      (key) => pasted.labels[key] !== undefined && parsed[key] !== undefined
    );
    if (found.length === 0) return;

    // Keeps the whole block out of the field that happened to have focus.
    event.preventDefault();
    event.stopPropagation();

    for (const key of found) {
      const value = parsed[key];
      if (value === undefined) continue;
      setValue(`credentials.${key}`, value, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
    }
    setFoundFields(found);
  };

  const foundNote = pasted && foundFields.length > 0 && (
    <p className="text-paragraph-xs text-text-sub flex items-center gap-1" aria-live="polite">
      <RiInformationFill className="text-text-soft size-4 shrink-0" />
      Found {formatList(foundFields.flatMap((key) => pasted.labels[key] ?? []))}
    </p>
  );

  const trackingGroup =
    guide.tracking && isTrackingAvailable
      ? provider.configurations?.find((group) => group.groupType === 'inboundWebhook')
      : undefined;
  const signingKeyConfig = trackingGroup?.configurations.find((config) => config.key === SIGNING_KEY);
  const { fileUpload } = guide;
  // Source and credentials, then tracking where the provider has it.
  const prepSteps = Number(Boolean(guide.prepStep));
  const isQuickSetup = !!fileUpload && (setupMode === 'quick' || !!fileUpload.isOnlyMode);
  const shownCredentials = orderCredentials(credentials, guide.fieldOrder)
    .filter((credential) => !guide.managedFields?.includes(credential.key as CredentialsKeyEnum))
    .map((credential) => ({
      ...credential,
      ...guide.fieldOverrides?.[credential.key],
    }));

  // Quick setup moves the credentials only tracking needs into the tracking step; without that step they stay put.
  const trackingFields =
    (isQuickSetup || isIamRole) && trackingGroup
      ? shownCredentials.filter((credential) =>
          guide.tracking?.quickSetupFields?.includes(credential.key as CredentialsKeyEnum)
        )
      : [];

  const renderField = (credential: IConfigCredential) => {
    if (providerId === EmailProviderIdEnum.Mailgun && credential.key === CredentialsKeyEnum.Domain) {
      return (
        <MailgunDomainFields
          key={credential.key}
          control={control}
          setValue={setValue}
          domainCredential={credential}
          userCredential={credentials.find((candidate) => candidate.key === CredentialsKeyEnum.User)}
          isReadOnly={isReadOnly}
        />
      );
    }

    const SenderLookupFields = getSenderLookupFields(providerId, setupMode);
    if (SenderLookupFields && credential.key === CredentialsKeyEnum.From) {
      return (
        <SenderLookupFields
          key={credential.key}
          control={control}
          setValue={setValue}
          fromCredential={credential}
          isReadOnly={isReadOnly}
        />
      );
    }

    if (regionPlaceholder.isListed(isQuickSetup) && credential.key === CredentialsKeyEnum.Region) {
      return (
        <AwsRegionField
          key={credential.key}
          control={control}
          label={credential.displayName}
          placeholder={regionPlaceholder.text}
          isReadOnly={isReadOnly}
        />
      );
    }

    const keyFileField = renderKeyFileField(fileUpload?.kind, credential, control, isReadOnly);
    if (keyFileField) return keyFileField;

    if (credential.key === guide.generatedSecret) {
      return (
        <SigningSecretField
          key={credential.key}
          control={control}
          setValue={setValue}
          credential={credential}
          encodingKey={guide.generatedSecretEncoding}
          isReadOnly={isReadOnly}
        />
      );
    }

    return guide.segmentedFields?.includes(credential.key as CredentialsKeyEnum) ? (
      <ChoiceField key={credential.key} credential={credential} control={control} isReadOnly={isReadOnly} />
    ) : (
      <CredentialSection key={credential.key} credential={credential} control={control} isReadOnly={isReadOnly} />
    );
  };

  // The choice between ways to authenticate (SES and SNS: IAM role or access key) leads the step it changes.
  const methodChoices = findMethodChoices(guide, shownCredentials);

  // Under the credentials: try them before connecting, once the ones the provider needs are filled in.
  const testSend = (
    <CredentialsTestSend
      providerId={providerId}
      providerName={provider.displayName}
      control={control}
      requiredKeys={shownCredentials
        .filter((credential) => credential.required && !trackingFields.some((field) => field.key === credential.key))
        .map((credential) => credential.key)}
      shownWhen={guide.shownWhen}
    />
  );

  return (
    <SetupStepperRail className="-ml-3 pb-4">
      {guide.prepStep && <ProviderLinkStep index={1} step={guide.prepStep} />}
      <ProviderLinkStep
        index={prepSteps + 1}
        step={{
          ...guide.sourceStep,
          description: guide.sourceStep.description(`Novu – ${environmentName ?? 'Development'}`),
        }}
      />
      {isQuickSetup ? (
        <SetupStep
          index={prepSteps + 2}
          status="current"
          title={fileUpload.title}
          description={fileUpload.description}
          extraContent={
            <div className="flex flex-col gap-3" onPasteCapture={handlePaste}>
              {methodChoices.map(renderField)}
              {fileUpload.kind === 'awsAccessKey' ? (
                <AwsAccessKeyUpload
                  control={control}
                  setValue={setValue}
                  keyIdCredential={shownCredentials.find((credential) => credential.key === CredentialsKeyEnum.ApiKey)}
                  secretCredential={shownCredentials.find(
                    (credential) => credential.key === CredentialsKeyEnum.SecretKey
                  )}
                  isReadOnly={isReadOnly}
                />
              ) : fileUpload.kind === 'apnsKey' ? (
                <ApnsKeyUpload
                  control={control}
                  setValue={setValue}
                  keyIdCredential={shownCredentials.find((credential) => credential.key === CredentialsKeyEnum.ApiKey)}
                  isReadOnly={isReadOnly}
                />
              ) : (
                <ServiceAccountUpload control={control} setValue={setValue} isReadOnly={isReadOnly} />
              )}
              {shownCredentials
                .filter(
                  (credential) =>
                    !fileUpload.fileKeys.includes(credential.key as CredentialsKeyEnum) &&
                    !methodChoices.includes(credential) &&
                    !trackingFields.some((field) => field.key === credential.key)
                )
                .map(renderField)}
              {foundNote}
              {testSend}
            </div>
          }
        />
      ) : (
        <SetupStep
          index={prepSteps + 2}
          status="current"
          title={guide.credentialsTitle ?? 'Enter your credentials'}
          description={guide.credentialsDescription}
          extraContent={
            <div className="flex flex-col gap-3" onPasteCapture={handlePaste}>
              <CredentialFields
                credentials={shownCredentials}
                moreOptions={guide.moreOptions}
                shownWhen={guide.shownWhen}
                control={control}
                renderField={renderField}
              />
              {foundNote}
              {testSend}
            </div>
          }
        />
      )}
      {guide.tracking && trackingGroup && (
        <SetupStep
          index={prepSteps + 3}
          status="current"
          title="Track delivery and opens (optional)"
          description={guide.tracking.description}
          extraContent={
            <div className="flex flex-col gap-4">
              <TrackingToggle
                control={control}
                label={guide.tracking.switchLabel}
                description={guide.tracking.switchDescription}
                isReadOnly={isReadOnly}
              />
              {isTrackingEnabled &&
                trackingFields.map((credential) => (
                  <CredentialSection
                    key={credential.key}
                    credential={credential}
                    control={control}
                    isReadOnly={isReadOnly}
                  />
                ))}
              {isTrackingEnabled && (
                <TrackingSigningKey
                  tracking={guide.tracking}
                  providerName={provider.displayName}
                  signingKeyConfig={signingKeyConfig}
                  control={control}
                  setValue={setValue}
                  isReadOnly={isReadOnly}
                />
              )}
            </div>
          }
        />
      )}
    </SetupStepperRail>
  );
}

/** A switch credential is on as a boolean, or as the string the form keeps until it is saved. */
function isSwitchOn(value: unknown): boolean {
  return value === true || value === 'true';
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '' && value !== false && value !== 'false';
}

/**
 * Step 2's fields: those shown only while their switch is on are left out until it is, and the guide's
 * `moreOptions` fold under a "More options" section. It starts open when one of them is set off its default, and the
 * user can close it; only an error among them keeps it open. Closing hides its fields but keeps them mounted, so they
 * are still validated.
 */
function CredentialFields({
  credentials,
  moreOptions,
  shownWhen,
  control,
  renderField,
}: {
  credentials: IConfigCredential[];
  moreOptions?: CredentialsKeyEnum[];
  shownWhen?: CredentialsGuide['shownWhen'];
  control: Control<IntegrationFormData>;
  renderField: (credential: IConfigCredential) => ReactNode;
}) {
  const values = useWatch({ control, name: 'credentials' }) as Record<string, unknown> | undefined;
  const { errors } = useFormState({ control, name: 'credentials' });
  const isMoreOption = (credential: IConfigCredential) => !!moreOptions?.includes(credential.key as CredentialsKeyEnum);
  const visible = credentials.filter((credential) => {
    const switchKey = shownWhen?.[credential.key as CredentialsKeyEnum];

    return !switchKey || isSwitchOn(values?.[switchKey]);
  });
  const main = visible.filter((credential) => !isMoreOption(credential));
  const more = visible.filter(isMoreOption);
  const errorKeys = Object.keys((errors.credentials as Record<string, unknown> | undefined) ?? {});
  // A field the user must fix keeps the section open, so the error stays in view.
  const hasError = more.some((credential) => errorKeys.includes(credential.key));
  // Values only decide how the section starts: open when one of the options is set to something other than its
  // default. After that the user opens and closes it.
  const [isOpen, setIsOpen] = useState(() =>
    more.some((credential) => hasValue(values?.[credential.key]) && values?.[credential.key] !== credential.value)
  );
  const isShownOpen = isOpen || hasError;
  const contentId = useId();

  return (
    <>
      {main.map(renderField)}
      {more.length > 0 && (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            aria-expanded={isShownOpen}
            aria-controls={contentId}
            onClick={() => setIsOpen(!isShownOpen)}
            className="text-label-xs text-text-sub hover:text-text-strong flex w-fit items-center gap-1"
          >
            <RiArrowRightSLine className={cn('size-4 transition-transform', isShownOpen && 'rotate-90')} />
            More options
          </button>
          {/* Hidden, not unmounted: react-hook-form skips unmounted fields, so a closed section would let a required
              field (token authentication's Auth URL) save empty. Its error then opens the section. */}
          <div id={contentId} className={cn('flex flex-col gap-3', !isShownOpen && 'hidden')}>
            {more.map(renderField)}
          </div>
        </div>
      )}
    </>
  );
}

/** The pasted form of a key file's fields, for providers whose credentials come as a file (Firebase, APNs). */
function renderKeyFileField(
  kind: NonNullable<CredentialsGuide['fileUpload']>['kind'] | undefined,
  credential: IConfigCredential,
  control: Control<IntegrationFormData>,
  isReadOnly?: boolean
) {
  const props = { control, label: credential.displayName, isReadOnly };

  if (kind === 'serviceAccount' && credential.key === CredentialsKeyEnum.ServiceAccount) {
    return <ServiceAccountPaste key={credential.key} {...props} />;
  }
  if (kind === 'apnsKey' && credential.key === CredentialsKeyEnum.SecretKey)
    return <ApnsKeyPaste key={credential.key} {...props} />;
  if (kind === 'apnsKey' && credential.key === CredentialsKeyEnum.Secure)
    return <ApnsEnvironmentField key={credential.key} {...props} />;

  return undefined;
}

/**
 * The key that verifies the provider's webhook events: nothing when Novu reads it from the provider, a secret Novu
 * makes up for the user to add as a header (Postmark), or the provider's key for the user to paste.
 */
function TrackingSigningKey({
  tracking,
  providerName,
  signingKeyConfig,
  control,
  setValue,
  isReadOnly,
}: {
  tracking: NonNullable<CredentialsGuide['tracking']>;
  providerName: string;
  signingKeyConfig?: ConfigConfiguration;
  control: Control<IntegrationFormData>;
  setValue: UseFormSetValue<IntegrationFormData>;
  isReadOnly?: boolean;
}) {
  if (tracking.generatesSecretHeader) {
    return (
      <GeneratedWebhookSecret
        providerName={providerName}
        control={control}
        setValue={setValue}
        isReadOnly={isReadOnly}
      />
    );
  }
  if (!signingKeyConfig || tracking.fetchesSigningKey) return null;

  return (
    <CredentialSection
      name="configurations"
      credential={{
        ...configurationToCredential(signingKeyConfig),
        placeholder: 'Paste the verification key from the provider',
      }}
      control={control}
      isReadOnly={isReadOnly}
    />
  );
}

/**
 * A short list of choices, such as SendGrid's region or Twilio's authentication method, as a segmented control.
 * An option without a value (Twilio's Auth token) is stored as an empty string, as the dropdown stores it; unset
 * shows the default choice.
 */
function ChoiceField({
  credential,
  control,
  isReadOnly,
}: {
  credential: IConfigCredential;
  control: Control<IntegrationFormData>;
  isReadOnly?: boolean;
}) {
  const labelId = useId();
  const options = (credential.dropdown ?? []).map((option) => ({
    value: typeof option.value === 'string' && option.value ? option.value : NO_VALUE,
    label: option.name,
  }));
  const fallback = typeof credential.value === 'string' && credential.value ? credential.value : NO_VALUE;

  return (
    <FormField
      control={control}
      name={`credentials.${credential.key}`}
      render={({ field }) => (
        <FormItem className="flex flex-col gap-1">
          <span id={labelId} className="text-label-xs text-text-sub">
            {credential.displayName}
            {credential.required && <span className="text-primary-base"> *</span>}
          </span>
          <FormControl>
            <SetupSegmentedControl
              aria-labelledby={labelId}
              value={typeof field.value === 'string' && field.value ? field.value : fallback}
              onValueChange={(value) => field.onChange(value === NO_VALUE ? '' : value)}
              options={options}
              disabled={isReadOnly}
            />
          </FormControl>
        </FormItem>
      )}
    />
  );
}

/** Copies text the user pastes into the provider, and says so for a moment. */
/** A step done in the provider's console: a link there, and text to copy into it when the step needs some. */
function ProviderLinkStep({ index, step }: { index: number; step: NonNullable<CredentialsGuide['prepStep']> }) {
  return (
    <SetupStep
      index={index}
      status="current"
      title={step.title}
      description={step.description}
      extraContent={
        <div className="flex flex-wrap gap-2">
          <SetupButton href={step.url}>{step.buttonLabel}</SetupButton>
          {step.copyable && <CopyTextButton {...step.copyable} />}
        </div>
      }
    />
  );
}

function CopyTextButton({ label, value }: { label: string; value: string }) {
  const [isCopied, setIsCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      showErrorToast('Couldn’t copy. Copy it from the docs instead.');

      return;
    }
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 1500);
  };

  return (
    <SetupButton
      onClick={() => void copy()}
      leadingIcon={
        isCopied ? <RiCheckLine className="size-3 shrink-0" /> : <RiFileCopyLine className="size-3 shrink-0" />
      }
    >
      <span aria-live="polite">{isCopied ? 'Copied' : label}</span>
    </SetupButton>
  );
}

function TrackingToggle({
  control,
  label,
  description,
  isReadOnly,
}: {
  control: Control<IntegrationFormData>;
  label: string;
  description: string;
  isReadOnly?: boolean;
}) {
  const switchId = useId();

  return (
    <FormField
      control={control}
      name={`configurations.${ACTIVITY_TRACKING_ENABLER}`}
      render={({ field }) => (
        <FormItem className="flex items-center gap-2 py-1">
          <label htmlFor={switchId} className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-label-sm text-text-strong">{label}</span>
            <span className="text-paragraph-xs text-text-sub">{description}</span>
          </label>
          <FormControl>
            <Switch
              id={switchId}
              checked={Boolean(field.value) && field.value !== 'false'}
              onCheckedChange={field.onChange}
              disabled={isReadOnly}
            />
          </FormControl>
        </FormItem>
      )}
    />
  );
}
