import { ChannelTypeEnum } from '@novu/shared';

export type TableIntegration = {
  integrationId: string;
  name: string;
  identifier: string;
  provider: string;
  providerId: string;
  channel: ChannelTypeEnum;
  environment: string;
  active: boolean;
  primary?: boolean;
  isPrimary?: boolean;
};

export type IntegrationFormData = {
  name: string;
  identifier: string;
  active: boolean;
  primary: boolean;
  credentials: Record<string, string>;
  configurations: Record<string, string>;
  check: boolean;
  environmentId: string;
  rules?: Record<string, unknown> | null;
  /**
   * Set on submit for providers with Quick setup / Manual, so the create flow knows which one ran. Not a field of the
   * form and not sent to the API.
   */
  setupMode?: 'quick' | 'manual';
};

export type IntegrationStep = 'select' | 'configure';

/**
 * Navigation state from a Manual setup to the new integration: the webhook secret the browser generated, which the
 * API only returns masked from then on, so the drawer can show it next to the webhook URL once.
 */
export type NewWebhookSecretState = { newWebhookSecret?: { integrationId: string; value: string } };

/** Navigation state: the integration's drawer opens right after it was connected, so it points out the test send. */
export type JustConnectedState = { justConnected?: boolean };

/** The integration a Quick setup made on the server, with the environment it lives in. */
export type QuickSetupResult = {
  integrationId: string;
  environmentId: string;
  /** Slack: the app Novu created. Microsoft Teams: the client ID of the app registration Novu created. */
  appId?: string;
  /** Microsoft Teams: true once the Microsoft sign-in was opened, from when the Azure resources are polled. */
  isAzureSetupStarted?: boolean;
  /** Microsoft Teams: counts the Azure setups started. Each one creates a new app registration. */
  azureSetupAttempt?: number;
  /** Microsoft Teams: the client ID an earlier Azure setup saved, which the next one replaces. */
  staleAppId?: string;
  /** The identifier the integration was created with: WhatsApp's Embedded Signup saves onto it, Slack's test install connects to it. */
  integrationIdentifier?: string;
  /** WhatsApp: the number once Embedded Signup has connected it. */
  isWhatsAppConnected?: boolean;
  connectedPhone?: string;
};
