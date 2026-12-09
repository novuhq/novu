import { InboxCountTypeEnum } from '../../../entities/integration/configuration.interface';
import { ConfigConfiguration, ConfigConfigurationGroup } from '../provider.interface';

const emailActivityTrackingTooltip =
  'When enabled, Novu will auto-configure delivery webhooks using your existing API key. If they lack permissions, follow the manual set-up guide.';

const sendgridConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Email Activity Tracking',
    tooltip: emailActivityTrackingTooltip,
    type: 'switch',
    required: false,
    links: [
      {
        text: 'manual set-up guide',
        url: 'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/sendgrid',
      },
    ],
  },
  {
    key: 'inboundWebhookSigningKey',
    displayName: 'Inbound Webhook Signing Key',
    type: 'string',
    required: false,
  },
];

const resendConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Email Activity Tracking',
    tooltip: emailActivityTrackingTooltip,
    type: 'switch',
    required: false,
    links: [
      {
        text: 'manual set-up guide',
        url: 'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/resend',
      },
    ],
  },
  {
    key: 'inboundWebhookSigningKey',
    displayName: 'Inbound Webhook Signing Key',
    type: 'string',
    required: false,
  },
];

/** Postmark doesn't sign webhooks: the signing key is the secret Novu's webhook sends in a header. */
const postmarkConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Email Activity Tracking',
    tooltip: emailActivityTrackingTooltip,
    type: 'switch',
    required: false,
    links: [
      {
        text: 'manual set-up guide',
        url: 'https://docs.novu.co/platform/integrations/email/activity-tracking',
      },
    ],
  },
  {
    key: 'inboundWebhookSigningKey',
    displayName: 'Webhook secret (X-Novu-Webhook-Secret header)',
    tooltip:
      'Set by Novu when it adds the webhook in Postmark. For a webhook added by hand, add the X-Novu-Webhook-Secret custom header in Postmark and enter the same value here.',
    type: 'string',
    required: false,
  },
];

/** Brevo doesn't sign webhooks: the signing key is the bearer token Novu's webhook sends in its Authorization header. */
const brevoConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Email Activity Tracking',
    tooltip: emailActivityTrackingTooltip,
    type: 'switch',
    required: false,
    links: [
      {
        text: 'manual set-up guide',
        url: 'https://docs.novu.co/platform/integrations/email/activity-tracking',
      },
    ],
  },
  {
    key: 'inboundWebhookSigningKey',
    displayName: 'Webhook bearer token',
    tooltip:
      'Set by Novu when it adds the webhook in Brevo. Every event must carry it as a bearer token; leave it empty for a webhook added by hand without one.',
    type: 'string',
    required: false,
  },
];

const anypostConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Email Activity Tracking',
    tooltip: emailActivityTrackingTooltip,
    type: 'switch',
    required: false,
    links: [
      {
        text: 'manual set-up guide',
        url: 'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/anypost',
      },
    ],
  },
  {
    key: 'inboundWebhookSigningKey',
    displayName: 'Inbound Webhook Signing Key',
    type: 'string',
    required: false,
  },
];

const mailgunConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Email Activity Tracking',
    tooltip: emailActivityTrackingTooltip,
    type: 'switch',
    required: false,
    links: [
      {
        text: 'manual set-up guide',
        url: 'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/mailgun',
      },
    ],
  },
  {
    key: 'inboundWebhookSigningKey',
    displayName: 'Inbound Webhook Signing Key',
    type: 'string',
    required: false,
  },
];

const sesConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Email Activity Tracking',
    tooltip: emailActivityTrackingTooltip,
    type: 'switch',
    required: false,
    links: [
      {
        text: 'manual set-up guide',
        url: 'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/ses',
      },
    ],
  },
];

const photonImessageConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Delivery & Read Receipts',
    tooltip:
      'When enabled, Photon delivers outbound-echo and read-receipt events to Novu so message activity reflects delivered/read state.',
    type: 'switch',
    required: false,
  },
  {
    key: 'inboundWebhookSigningKey',
    displayName: 'Inbound Webhook Signing Key',
    type: 'string',
    required: false,
  },
];

export const photonImessageGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: photonImessageConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide: 'https://docs.photon.codes',
  },
];

export const pushConfigurations: ConfigConfiguration[] = [
  {
    key: 'inboundWebhookEnabled',
    displayName: 'Push Activity Tracking',
    tooltip: 'Enable receiving push events to track delivery status and user interactions with push notifications.',
    type: 'switch',
    required: false,
  },
  {
    key: 'pushResources',
    displayName: 'Push Resources',
    type: 'pushResources',
    required: false,
  },
];

const pushActivityTrackingGroup = (setupWebhookUrlGuide: string): ConfigConfigurationGroup => ({
  groupType: 'inboundWebhook',
  configurations: pushConfigurations,
  enabler: 'inboundWebhookEnabled',
  setupWebhookUrlGuide,
});

export const sendgridGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: sendgridConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide:
      'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/sendgrid',
  },
];

export const resendGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: resendConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide:
      'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/resend',
  },
];

export const postmarkGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: postmarkConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide: 'https://docs.novu.co/platform/integrations/email/activity-tracking',
  },
];

export const brevoGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: brevoConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide: 'https://docs.novu.co/platform/integrations/email/activity-tracking',
  },
];

export const anypostGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: anypostConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide:
      'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/anypost',
  },
];

export const mailgunGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: mailgunConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide:
      'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/mailgun',
  },
];

export const sesGroupConfigurations: ConfigConfigurationGroup[] = [
  {
    groupType: 'inboundWebhook',
    configurations: sesConfigurations,
    enabler: 'inboundWebhookEnabled',
    setupWebhookUrlGuide: 'https://docs.novu.co/platform/integrations/email/activity-tracking/manual-configuration/ses',
  },
];

export const pushpadGroupConfigurations: ConfigConfigurationGroup[] = [
  pushActivityTrackingGroup('https://developer.android.com/develop/ui/views/notifications/build-notification'),
];

export const fcmGroupConfigurations: ConfigConfigurationGroup[] = [
  pushActivityTrackingGroup('https://developer.android.com/develop/ui/views/notifications/build-notification'),
  {
    groupType: 'crossChannelConfigs',
    configurations: [
      {
        key: 'inboxCount',
        displayName: 'Use inbox count in badge',
        type: 'dropdown',
        value: InboxCountTypeEnum.NONE,
        placeholder: 'Select count type',
        dropdown: [
          { name: 'None', value: InboxCountTypeEnum.NONE },
          { name: 'Unread', value: InboxCountTypeEnum.UNREAD },
          { name: 'Unseen', value: InboxCountTypeEnum.UNSEEN },
        ],
        required: false,
        tooltip:
          'When selected, Novu will include the Inbox unread or unseen count in the FCM message payload. This will allow you to display the count in the app badge or use it in your custom logic.',
      },
    ],
    setupWebhookUrlGuide: 'https://docs.novu.co/platform/integrations/push?utm_campaign=in-app',
  },
];

export const expoGroupConfigurations: ConfigConfigurationGroup[] = [
  pushActivityTrackingGroup('https://docs.expo.dev/push-notifications/sending-notifications/'),
];

export const apnsGroupConfigurations: ConfigConfigurationGroup[] = [
  pushActivityTrackingGroup(
    'https://developer.apple.com/documentation/usernotifications/unusernotificationcenterdelegate'
  ),
];

export const pushWebhookGroupConfigurations: ConfigConfigurationGroup[] = [
  pushActivityTrackingGroup('https://docs.novu.co/platform/integrations/push/push-webhook?utm_campaign=in-app'),
];

export const oneSignalGroupConfigurations: ConfigConfigurationGroup[] = [
  pushActivityTrackingGroup('https://docs.novu.co/platform/integrations/push/onesignal'),
];

export const pusherBeamsGroupConfigurations: ConfigConfigurationGroup[] = [
  pushActivityTrackingGroup('https://docs.novu.co/platform/integrations/push/pusher-beams'),
];
