import {
  ChannelTypeEnum,
  IEnvironment,
  IIntegration,
  IntegrationKindEnum,
  type ITestIntegrationConnectionResponse,
  type WhatsAppSignupLinkStatus,
} from '@novu/shared';

export type { WhatsAppSignupLinkStatus };

import { del, get, getApiBaseUrl, NovuApiError, post, put } from './api.client';

export type HealthCheckStatus = 'ready' | 'pending' | 'failed';

export type MsTeamsHealthCheckResult = {
  appRegistration: HealthCheckStatus | null;
  azureBotCreated: HealthCheckStatus | null;
  teamsAppCatalog: HealthCheckStatus | null;
  permissions: HealthCheckStatus | null;
  allReady: boolean;
};

export type CreateIntegrationData = {
  providerId: string;
  channel?: ChannelTypeEnum;
  kind?: IntegrationKindEnum;
  credentials: Record<string, unknown>;
  /** Duplicating: the integration whose stored secrets replace the masked values in `credentials`. */
  secretsSourceIntegrationId?: string;
  configurations?: Record<string, string>;
  name: string;
  identifier?: string;
  active: boolean;
  primary?: boolean;
  _environmentId?: string;
  rules?: Record<string, unknown> | null;
  /** Legacy routing filters; the API ignores them when `rules` is set. */
  conditions?: IIntegration['conditions'];
};

export enum CheckIntegrationResponseEnum {
  INVALID_EMAIL = 'invalid_email',
  BAD_CREDENTIALS = 'bad_credentials',
  SUCCESS = 'success',
  FAILED = 'failed',
}

export type UpdateIntegrationData = {
  name: string;
  identifier: string;
  active: boolean;
  primary: boolean;
  credentials: Record<string, unknown>;
  configurations: Record<string, string>;
  check: boolean;
  rules?: Record<string, unknown> | null;
};

export async function generateLinkUserOAuthUrl({
  environment,
  integrationIdentifier,
  subscriberId,
  connectionIdentifier,
}: {
  environment: IEnvironment;
  integrationIdentifier: string;
  subscriberId: string;
  connectionIdentifier?: string;
}): Promise<string> {
  const response = await post<{ data: { url: string } }>('/integrations/channel-endpoints/oauth', {
    environment,
    body: { integrationIdentifier, subscriberId, connectionIdentifier },
  });

  return response.data.url;
}

export async function generateConnectOAuthUrl({
  environment,
  integrationIdentifier,
  subscriberId,
  connectionIdentifier,
  autoLinkUser,
}: {
  environment: IEnvironment;
  integrationIdentifier: string;
  subscriberId: string;
  connectionIdentifier?: string;
  autoLinkUser?: boolean;
}): Promise<string> {
  const response = await post<{ data: { url: string } }>('/integrations/channel-connections/oauth', {
    environment,
    body: { integrationIdentifier, subscriberId, connectionIdentifier, autoLinkUser },
  });

  return response.data.url;
}

export async function getIntegrations({ environment }: { environment: IEnvironment }) {
  // TODO: This is a technical debt on the API side.
  // Integrations work across environments, so we should not need to pass the environment ID here.
  const { data } = await get<{ data: IIntegration[] }>('/integrations', { environment });

  return data;
}

export async function deleteIntegration({ id, environment }: { id: string; environment: IEnvironment }) {
  return del<{ acknowledged: boolean; status: number }>(`/integrations/${id}`, {
    environment: environment,
  });
}

export async function createIntegration(data: CreateIntegrationData, environment: IEnvironment) {
  return await post<{ data: IIntegration }>('/integrations', {
    body: data,
    environment: environment,
  });
}

export async function setAsPrimaryIntegration(integrationId: string, environment: IEnvironment) {
  return post(`/integrations/${integrationId}/set-primary`, {
    environment: environment,
  });
}

export type AutoConfigureIntegrationResponse = {
  success: boolean;
  message?: string;
  integration?: IIntegration;
};

export async function autoConfigureIntegration(integrationId: string, environment: IEnvironment) {
  const response = await post<{ data: AutoConfigureIntegrationResponse }>(
    `/integrations/${integrationId}/auto-configure`,
    {
      environment: environment,
    }
  );

  return response.data;
}

/** Updates only the fields given; the rest of the integration stays as it is. */
export async function updateIntegration(
  integrationId: string,
  data: Partial<UpdateIntegrationData>,
  environment: IEnvironment
) {
  return await put<IIntegration>(`/integrations/${integrationId}`, {
    body: data,
    environment: environment,
  });
}

export type SlackQuickSetupParams = {
  configToken: string;
  /** The Slack app's name; defaults to the integration name. */
  appName?: string;
  /** Leave out to create a notifications app, which only sends messages. */
  agentId?: string;
  subscriberId?: string;
  connectionIdentifier?: string;
};

export async function slackQuickSetup(
  integrationId: string,
  params: SlackQuickSetupParams,
  environment: IEnvironment
): Promise<{ appId?: string }> {
  const response = await post<{ data: { appId?: string } }>(`/integrations/${integrationId}/slack-quick-setup`, {
    body: params,
    environment,
  });

  return response.data ?? {};
}

export type WhatsAppEmbeddedSignupParams = {
  code: string;
  wabaId: string;
  phoneNumberId: string;
  integrationIdentifier: string;
  /** Leave out to only save the credentials, with no agent webhook, as the integration store does. */
  agentIdentifier?: string;
};

export type WhatsAppEmbeddedSignupResult = {
  success: boolean;
  integrationId?: string;
  integrationIdentifier?: string;
  callbackUrl?: string;
  wabaId?: string;
  displayPhoneNumber?: string;
  phoneRegistrationWarning?: string;
  error?: {
    code: string;
    message: string;
  };
  webhookReason?: {
    code: string;
    message: string;
  };
};

/** DMs the signed-in user a test message from the Slack integration they added to their workspace. */
export async function sendSlackTestMessage(integrationId: string, environment: IEnvironment): Promise<void> {
  await post(`/integrations/${integrationId}/slack-test-message`, { environment });
}

export type IntegrationTestMessageResult = {
  sent: true;
  /** Where the test went: the signed-in user's own address, or the phone number they typed. */
  to?: string;
  /** Something to know although the provider took the message, such as a check Novu couldn't run. */
  note?: string;
};

/**
 * "Send test" in the connect form, before the integration exists: one fixed message through the provider and the
 * credentials typed into the form, to the signed-in user, the provider's own endpoint or a number they type. Nothing
 * is saved.
 */
export async function sendUnsavedIntegrationTestMessage(
  environment: IEnvironment,
  body: {
    providerId: string;
    credentials: Record<string, unknown>;
    /** A phone number in E.164, for the providers whose test goes to a number the user types. */
    to?: string;
  }
): Promise<IntegrationTestMessageResult> {
  const { data } = await post<{ data: IntegrationTestMessageResult }>('/integrations/test-message', {
    environment,
    body,
  });

  return data;
}

export async function completeWhatsAppEmbeddedSignup(
  params: WhatsAppEmbeddedSignupParams,
  environment: IEnvironment
): Promise<WhatsAppEmbeddedSignupResult> {
  const response = await post<{ data: WhatsAppEmbeddedSignupResult }>('/integrations/whatsapp/embedded-signup', {
    body: params,
    environment,
  });

  return response.data;
}

export async function getMsTeamsArmTemplateDeployUrl(
  integrationId: string,
  environment: IEnvironment
): Promise<{ deployUrl: string }> {
  const { data } = await get<{ data: { deployUrl: string } }>(
    `/integrations/${integrationId}/msteams-arm-template/deploy-url`,
    { environment }
  );

  return data;
}

export async function getAzureSetupOauthUrl(
  integrationId: string,
  environment: IEnvironment
): Promise<{ url: string }> {
  const { data } = await get<{ data: { url: string } }>(
    `/integrations/${integrationId}/msteams-azure-setup/oauth-url`,
    { environment }
  );

  return data;
}

/**
 * Checks the integration's stored credentials against its provider. Read-only: it never pauses anything itself.
 * `credentials`, such as a replacement not saved yet, are checked in place of the stored ones; masked values keep them.
 */
export async function testIntegrationConnection(
  integrationId: string,
  environment: IEnvironment,
  credentials?: Record<string, unknown>
): Promise<ITestIntegrationConnectionResponse> {
  const { data } = await post<{ data: ITestIntegrationConnectionResponse }>(
    `/integrations/${integrationId}/test-connection`,
    { environment, ...(credentials ? { body: { credentials } } : {}) }
  );

  return data;
}

export async function getMsTeamsHealthCheck(
  integrationId: string,
  environment: IEnvironment,
  checks?: string[]
): Promise<MsTeamsHealthCheckResult> {
  const params = checks?.length ? `?checks=${checks.join(',')}` : '';
  const { data } = await get<{ data: MsTeamsHealthCheckResult }>(
    `/integrations/${integrationId}/msteams-health${params}`,
    { environment }
  );

  return data;
}

export type IntegrationStoreTelegramMobileLink = {
  token: string;
  url: string;
  /** ISO timestamp when the link expires. */
  expiresAt: string;
};

type IntegrationStoreTelegramMobileLinkEnvelope = { data: IntegrationStoreTelegramMobileLink };

/**
 * Issues an opaque, single-use, short-lived setup token that lets an unauthenticated
 * mobile visitor create a Telegram integration from the Integration Store
 * create flow. The integration is created server-side on submit.
 */
export async function requestIntegrationStoreTelegramMobileLink(
  environment: IEnvironment
): Promise<IntegrationStoreTelegramMobileLink> {
  const response = await post<IntegrationStoreTelegramMobileLinkEnvelope>(`/integrations/telegram/mobile-link`, {
    environment,
  });

  return response.data;
}

export type IntegrationStoreTelegramMobileLinkStatus =
  | { valid: true; providerName: string }
  | { valid: false; reason: 'expired' | 'used' | 'invalid' };

/**
 * Public, unauthenticated request used by the mobile landing page where the
 * visitor does not have a Clerk session.
 */
export async function getIntegrationStoreTelegramMobileSetupStatus(
  token: string,
  signal?: AbortSignal
): Promise<IntegrationStoreTelegramMobileLinkStatus> {
  const url = `${getApiBaseUrl()}/v1/integrations/telegram/mobile-configure/status?token=${encodeURIComponent(token)}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    signal,
  });

  const data = await safeJson(response);

  if (!response.ok) {
    throw new NovuApiError(extractErrorMessage(data) ?? 'Failed to load setup link', response.status, data);
  }

  return unwrapEnvelope(data) as IntegrationStoreTelegramMobileLinkStatus;
}

export type SubmitIntegrationStoreTelegramMobileCredentialsResult = {
  success: true;
  botUsername: string;
  integrationId: string;
  integrationIdentifier: string;
};

export type SubmitIntegrationStoreTelegramMobileCredentialsError = {
  code: 'token_invalid' | 'token_expired' | 'token_already_used' | 'unknown';
  message: string;
};

export class IntegrationStoreTelegramMobileSubmitError extends Error {
  constructor(
    public readonly code: SubmitIntegrationStoreTelegramMobileCredentialsError['code'],
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

export async function submitIntegrationStoreTelegramMobileCredentials(
  token: string,
  botToken: string
): Promise<SubmitIntegrationStoreTelegramMobileCredentialsResult> {
  const url = `${getApiBaseUrl()}/v1/integrations/telegram/mobile-configure`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, botToken }),
  });

  const data = await safeJson(response);

  if (!response.ok) {
    const code = extractErrorCode(data);
    const message = extractErrorMessage(data) ?? 'Failed to create Telegram integration';
    throw new IntegrationStoreTelegramMobileSubmitError(code, message, response.status);
  }

  return unwrapEnvelope(data) as SubmitIntegrationStoreTelegramMobileCredentialsResult;
}

/**
 * Public, unauthenticated request used by the tokenized WhatsApp signup page
 * opened from `npx novu connect` (the visitor may have no Novu session at all).
 */
export async function getWhatsAppSignupLinkStatus(
  token: string,
  signal?: AbortSignal
): Promise<WhatsAppSignupLinkStatus> {
  const url = `${getApiBaseUrl()}/v1/integrations/whatsapp/signup/status?token=${encodeURIComponent(token)}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    signal,
  });

  const data = await safeJson(response);

  if (!response.ok) {
    throw new NovuApiError(extractErrorMessage(data) ?? 'Failed to load signup link', response.status, data);
  }

  return unwrapEnvelope(data) as WhatsAppSignupLinkStatus;
}

export type CompleteWhatsAppSignupPublicParams = {
  token: string;
  code: string;
  wabaId: string;
  phoneNumberId: string;
};

export type WhatsAppSignupSubmitErrorCode = 'token_invalid' | 'token_expired' | 'token_already_used' | 'unknown';

export class WhatsAppSignupSubmitError extends Error {
  constructor(
    public readonly code: WhatsAppSignupSubmitErrorCode,
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

/**
 * Public, unauthenticated completion for the tokenized WhatsApp signup page.
 * Trust comes from the opaque token minted by the connect CLI.
 */
export async function completeWhatsAppSignupPublic(
  params: CompleteWhatsAppSignupPublicParams
): Promise<WhatsAppEmbeddedSignupResult> {
  const url = `${getApiBaseUrl()}/v1/integrations/whatsapp/signup`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = await safeJson(response);

  if (!response.ok) {
    const code = extractErrorCode(data);
    const message = extractErrorMessage(data) ?? 'Failed to complete WhatsApp signup';
    throw new WhatsAppSignupSubmitError(code, message, response.status);
  }

  return unwrapEnvelope(data) as WhatsAppEmbeddedSignupResult;
}

// biome-ignore lint/plugin: pre-existing; raw response bodies are parsed by each caller
async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Public mobile endpoints use raw `fetch` (no `api.client`), so the standard
 * `{ data: ... }` envelope from the API's `ResponseInterceptor` must be
 * unwrapped manually.
 */
// biome-ignore lint/plugin: pre-existing; raw response bodies are parsed by each caller
function unwrapEnvelope(data: unknown): unknown {
  if (data && typeof data === 'object' && 'data' in (data as Record<string, unknown>)) {
    return (data as { data: unknown }).data;
  }

  return data;
}

function extractErrorMessage(data: unknown): string | undefined {
  if (data && typeof data === 'object' && 'message' in data) {
    const message = (data as { message: unknown }).message;
    if (typeof message === 'string') return message;
    if (message && typeof message === 'object' && 'message' in (message as object)) {
      const inner = (message as { message: unknown }).message;

      return typeof inner === 'string' ? inner : undefined;
    }
  }

  return undefined;
}

function extractErrorCode(data: unknown): SubmitIntegrationStoreTelegramMobileCredentialsError['code'] {
  if (!data || typeof data !== 'object') return 'unknown';

  const message = (data as { message?: unknown }).message;
  const candidate =
    typeof message === 'object' && message !== null && 'code' in (message as object)
      ? (message as { code?: unknown }).code
      : (data as { code?: unknown }).code;

  if (candidate === 'token_invalid' || candidate === 'token_expired' || candidate === 'token_already_used') {
    return candidate;
  }

  return 'unknown';
}

export type MailgunDomain = {
  name: string;
  /** Mailgun's verification state, e.g. "active" or "unverified". */
  state: string;
  isSandbox: boolean;
  region: 'us' | 'eu';
};

export type ListMailgunDomainsResult = {
  /** "unauthorized": Mailgun refused the key, or it is a domain's sending key, which can't list domains. */
  status: 'ok' | 'unauthorized' | 'unreachable';
  domains: MailgunDomain[];
};

/** The sending domains a Mailgun API key can see, for the connect form. The key is not stored. */
export async function listMailgunDomains(
  apiKey: string,
  environment: IEnvironment,
  signal?: AbortSignal
): Promise<ListMailgunDomainsResult> {
  const { data } = await post<{ data: ListMailgunDomainsResult }>('/integrations/mailgun/domains', {
    environment,
    body: { apiKey },
    signal,
  });

  return data;
}

export type PostmarkServer = {
  name: string;
  /** "Sandbox" servers accept mail but never deliver it. */
  deliveryType: 'Live' | 'Sandbox';
  /** The server's page in Postmark. */
  serverLink?: string;
  trackOpens: boolean;
  /** None, HtmlAndText, HtmlOnly or TextOnly. */
  trackLinks: string;
};

export type PostmarkSender = { email: string; name?: string };

export type GetPostmarkServerResult = {
  /** "unauthorized": Postmark refused the token: a wrong one, or an account token, which can't send. */
  status: 'ok' | 'unauthorized' | 'unreachable';
  server?: PostmarkServer;
  /** The From addresses the server sent from lately, most used first. */
  senders: PostmarkSender[];
};

/** The server a Postmark server token belongs to and its recent senders, for the connect form. The token is not stored. */
export async function getPostmarkServer(
  apiKey: string,
  environment: IEnvironment,
  signal?: AbortSignal
): Promise<GetPostmarkServerResult> {
  const { data } = await post<{ data: GetPostmarkServerResult }>('/integrations/postmark/server', {
    environment,
    body: { apiKey },
    signal,
  });

  return data;
}

export type BrevoAccount = {
  companyName?: string;
  email?: string;
  /** free, payAsYouGo or subscription. */
  planType?: string;
};

export type GetBrevoAccountResult = {
  /**
   * "unauthorized": Brevo refused the key: a wrong one, or an SMTP key. "ipBlocked": the key is valid, but the account
   * only accepts API calls from its Authorised IPs, which Novu's servers aren't.
   */
  status: 'ok' | 'unauthorized' | 'ipBlocked' | 'unreachable';
  account?: BrevoAccount;
  /** The account's active senders. */
  senders: { email: string; name?: string }[];
  /** False when Brevo didn't list the senders, so an empty list says nothing about the account. */
  areSendersListed: boolean;
};

/** The account a Brevo API key belongs to and its active senders, for the connect form. The key is not stored. */
export async function getBrevoAccount(
  apiKey: string,
  environment: IEnvironment,
  signal?: AbortSignal
): Promise<GetBrevoAccountResult> {
  const { data } = await post<{ data: GetBrevoAccountResult }>('/integrations/brevo/account', {
    environment,
    body: { apiKey },
    signal,
  });

  return data;
}
