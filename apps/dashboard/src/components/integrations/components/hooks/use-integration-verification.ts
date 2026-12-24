import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  EmailProviderIdEnum,
  type IEnvironment,
  type IIntegration,
  IntegrationConnectionStatusEnum,
  type ITestIntegrationConnectionResponse,
  PushProviderIdEnum,
  SmsProviderIdEnum,
} from '@novu/shared';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { testIntegrationConnection } from '@/api/integrations';
import { useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';
import type { StatusTone } from '../status-dot';
import { isDemoIntegration } from '../utils/helpers';

/** What an integration's last "Verify integration" check found, as the drawer shows it. */
export type IntegrationVerification = {
  tone: StatusTone;
  /** Short status, e.g. "Connected" or "Verification failed". */
  label: string;
  /** What the provider said, when the check didn't pass. */
  message?: string;
  /** Whether this comes from a check, running or done, rather than from the integration being on or paused. */
  fromCheck: boolean;
};

export function getIntegrationVerificationQueryKey(integrationId: string) {
  return ['integration-verification', integrationId];
}

/** Inbox has no provider credentials, and Novu owns the demo providers' credentials, so neither can be verified. */
export function canVerifyIntegration(integration: IIntegration) {
  return integration.channel !== ChannelTypeEnum.IN_APP && !isDemoIntegration(integration.providerId);
}

/**
 * The providers whose connection the API can test: those implementing `verifyCredentials` in `@novu/providers`, plus
 * MS Teams, which the API checks through Microsoft Graph. For any other provider "Verify integration" can only answer
 * that it isn't supported. Add a provider here when it gains `verifyCredentials`.
 */
const PROVIDERS_WITH_CONNECTION_TEST: ReadonlySet<string> = new Set<string>([
  EmailProviderIdEnum.Anypost,
  EmailProviderIdEnum.Braze,
  EmailProviderIdEnum.CustomSMTP,
  EmailProviderIdEnum.Infobip,
  EmailProviderIdEnum.MailerSend,
  EmailProviderIdEnum.Mailjet,
  EmailProviderIdEnum.Mailtrap,
  EmailProviderIdEnum.Mandrill,
  EmailProviderIdEnum.Outlook365,
  EmailProviderIdEnum.Plunk,
  EmailProviderIdEnum.Postmark,
  EmailProviderIdEnum.Resend,
  EmailProviderIdEnum.SES,
  EmailProviderIdEnum.SendGrid,
  EmailProviderIdEnum.SparkPost,
  SmsProviderIdEnum.AfricasTalking,
  SmsProviderIdEnum.BrevoSms,
  SmsProviderIdEnum.Clicksend,
  SmsProviderIdEnum.Infobip,
  SmsProviderIdEnum.MessageBird,
  SmsProviderIdEnum.Nexmo,
  SmsProviderIdEnum.Plivo,
  SmsProviderIdEnum.Sinch,
  SmsProviderIdEnum.SNS,
  SmsProviderIdEnum.Telnyx,
  SmsProviderIdEnum.Twilio,
  PushProviderIdEnum.FCM,
  PushProviderIdEnum.OneSignal,
  PushProviderIdEnum.Pushpad,
  ChatProviderIdEnum.Line,
  ChatProviderIdEnum.MsTeams,
  ChatProviderIdEnum.Telegram,
  ChatProviderIdEnum.WhatsAppBusiness,
]);

/** Whether to offer "Verify integration" for it: it can be verified and its provider supports the check. */
export function canOfferVerifyIntegration(integration: IIntegration) {
  return canVerifyIntegration(integration) && PROVIDERS_WITH_CONNECTION_TEST.has(integration.providerId);
}

function toVerification(
  integration: IIntegration,
  result: ITestIntegrationConnectionResponse | undefined,
  isChecking: boolean
): IntegrationVerification {
  if (!integration.active) return { tone: 'neutral', label: 'Paused', fromCheck: false };
  if (isChecking) return { tone: 'neutral', label: 'Verifying…', fromCheck: true };

  switch (result?.status) {
    case IntegrationConnectionStatusEnum.VALID:
      return { tone: 'success', label: 'Connected', fromCheck: true };
    case IntegrationConnectionStatusEnum.INVALID:
      return { tone: 'error', label: 'Verification failed', message: result.message, fromCheck: true };
    case IntegrationConnectionStatusEnum.UNREACHABLE:
      return { tone: 'warning', label: 'Provider unreachable', message: result.message, fromCheck: true };
    case IntegrationConnectionStatusEnum.INCONCLUSIVE:
      return { tone: 'neutral', label: 'Verification inconclusive', fromCheck: true };
    case undefined:
      // Nothing checked in this browser lately: show the last rejection the API kept, if there is one.
      if (integration.verificationError) {
        return {
          tone: 'error',
          label: 'Verification failed',
          message: integration.verificationError.message,
          fromCheck: true,
        };
      }

      return { tone: 'success', label: 'Active', fromCheck: false };
    default:
      // Not verified yet, the provider can't be verified, or the check couldn't run: the integration is on, so it
      // shows as active, in green on its card too. A failed check is what turns it red or amber, here and on the card.
      return { tone: 'success', label: 'Active', fromCheck: false };
  }
}

const VERIFICATION_CACHE_TIME_MS = 10 * 60_000;

/**
 * The cached check result, while it's still the latest word. A mounted card keeps its query alive past `gcTime`, so
 * the result is given its own lifetime, and a rejection the API kept since (say, from a teammate's check) wins over it.
 */
function currentResult(
  integration: IIntegration,
  query: { data?: ITestIntegrationConnectionResponse; dataUpdatedAt: number } | undefined
): ITestIntegrationConnectionResponse | undefined {
  if (!query?.data) return undefined;
  if (Date.now() - query.dataUpdatedAt > VERIFICATION_CACHE_TIME_MS) return undefined;

  const savedAt = integration.verificationError ? Date.parse(integration.verificationError.checkedAt) : Number.NaN;
  if (savedAt > query.dataUpdatedAt) return undefined;

  return query.data;
}
/** The caller of `verify` shows its own error, so the app-wide query error toast stays out of it. */
const VERIFICATION_QUERY_META = { showError: false };

function runCheck(integration: IIntegration, environments: IEnvironment[] | undefined) {
  const environment = environments?.find((env) => env._id === integration._environmentId);
  if (!environment) throw new Error('The integration has no environment.');

  return testIntegrationConnection(integration._id, environment);
}

/**
 * Runs "Verify integration" now and keeps the result where `useIntegrationVerification` reads it, so a check started
 * from a card shows in the drawer too.
 */
export function useVerifyIntegration() {
  const queryClient = useQueryClient();
  const { environments } = useEnvironment();

  return async (integration: IIntegration) => {
    const result = await queryClient.fetchQuery({
      queryKey: getIntegrationVerificationQueryKey(integration._id),
      queryFn: () => runCheck(integration, environments),
      staleTime: 0,
      gcTime: VERIFICATION_CACHE_TIME_MS,
      retry: false,
      meta: VERIFICATION_QUERY_META,
    });
    // The API keeps a rejection on the integration and clears it on a pass, so reload the list to pick that up.
    void queryClient.invalidateQueries({ queryKey: [QueryKeys.fetchIntegrations] });

    return result;
  };
}

/**
 * The last "Verify integration" result per integration. Checks never run on their own: for some
 * providers the check sends a real message (e.g. a test email), so it only runs when the user asks with
 * `verify`. A result is kept for a while, so reopening the drawer still shows it.
 */
export function useIntegrationVerification(integrations: IIntegration[], environments: IEnvironment[] | undefined) {
  const verify = useVerifyIntegration();

  const queries = useQueries({
    queries: integrations.map((integration) => ({
      queryKey: getIntegrationVerificationQueryKey(integration._id),
      queryFn: () => runCheck(integration, environments),
      // Read the cache only; `verify` is the one way a check starts.
      enabled: false,
      gcTime: VERIFICATION_CACHE_TIME_MS,
      retry: false,
      meta: VERIFICATION_QUERY_META,
    })),
  });

  const verificationById = new Map(
    integrations.map((integration, index) => {
      const query = queries[index];

      return [integration._id, toVerification(integration, currentResult(integration, query), !!query?.isFetching)];
    })
  );

  return { verificationById, verify };
}
