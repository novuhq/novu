import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  CredentialsKeyEnum,
  EmailProviderIdEnum,
  getNewIntegrationAuthCredentials,
  IIntegration,
  IntegrationConnectionStatusEnum,
  IProviderConfig,
  isMaskedSecret,
  PermissionsEnum,
  PushProviderIdEnum,
  SmsProviderIdEnum,
  ToolProviderIdEnum,
} from '@novu/shared';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { RiInputField, RiRefreshLine } from 'react-icons/ri';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  type MsTeamsHealthCheckResult,
  testIntegrationConnection,
  type WhatsAppEmbeddedSignupResult,
} from '@/api/integrations';
import type { EmbeddedSignupCompletion } from '@/components/agents/whatsapp-embedded-signup-button';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/primitives/accordion';
import { LinkButton } from '@/components/primitives/button-link';
import { Form, FormRoot } from '@/components/primitives/form/form';
import { Label } from '@/components/primitives/label';
import { showErrorToast, showSuccessToast, showWarningToast } from '@/components/primitives/sonner-helpers';
import { useEnvironment } from '@/context/environment/hooks';
import { Protect } from '@/utils/protect';
import { ROUTES } from '@/utils/routes';
import { cn } from '../../../utils/ui';
import { InlineToast } from '../../primitives/inline-toast';
import { EnvironmentDropdown } from '../../side-navigation/environment-dropdown';
import { IntegrationFormData } from '../types';
import { useIntegrationFormEnvironments } from '../use-integration-form-environments';
import { countIntegrationConditions, formatConditionsCount } from '../utils/integration-conditions';
import { CredentialLinkProvider } from './credential-link-context';
import { CredentialSection } from './credential-section';
import { CredentialsReplacementProvider } from './credentials-replacement-context';
import { CustomSmtpSetup } from './custom-smtp-setup';
import { GuidedCredentialsSetup } from './guided-credentials-setup';
import { canVerifyIntegration } from './hooks/use-integration-verification';
import { useIsActivityTrackingAvailable } from './hooks/use-is-activity-tracking-available';
import { useVisibleProviderCredentials } from './hooks/use-visible-provider-credentials';
import { IntegrationConditionsDrawer } from './integration-conditions-drawer';
import { GeneralSettings } from './integration-general-settings';
import { MsTeamsManualSetup } from './msteams-manual-setup';
import { MsTeamsQuickSetup } from './msteams-quick-setup';
import { ProviderDeprecationNotice } from './provider-deprecation';
import {
  AdvancedSettings,
  type ProviderSetupMode,
  SettingsSection,
  SetupCard,
  SetupDocsLink,
  SetupEnvironment,
  SetupTip,
} from './provider-setup-layout';
import { SlackCredentialsPaste } from './slack-credentials-paste';
import { SlackManualSetup } from './slack-manual-setup';
import { SlackQuickSetup } from './slack-quick-setup';
import { TelegramCredentialsPaste, type TelegramCredentialsPasteMobileSetup } from './telegram-credentials-paste';
import { TelegramQuickSetup } from './telegram-quick-setup';
import { CredentialsTestSend } from './test-send-step';
import { ToolWebhookSettings } from './tool-webhook-settings';
import { useSlackCredentialsPasteFallback } from './use-slack-credentials-paste-fallback';
import { useWhatsAppCredentialsPasteFallback } from './use-whatsapp-credentials-paste-fallback';
import {
  ACTIVITY_TRACKING_ENABLER,
  channelNoun,
  cleanCredentials,
  hasGuidedActivityTracking,
  isDemoIntegration,
  isGuidedSetupProvider,
  isSecureCredential,
  usesProviderSetupLayout,
} from './utils/helpers';
import { mergeSavedValues } from './utils/merge-saved-values';
import { getApiKeyLink } from './utils/provider-api-key-links';
import { CUSTOM_SMTP_DEFAULT_CREDENTIALS } from './utils/smtp-encryption';
import { VerifyingIndicator } from './verifying-indicator';
import { WhatsAppCredentialsPaste } from './whatsapp-credentials-paste';
import { WhatsAppCredentialsValidator } from './whatsapp-credentials-validator';
import { WhatsAppManualSetup } from './whatsapp-manual-setup';
import { WhatsAppQuickSetup } from './whatsapp-quick-setup';

type IntegrationConfigurationProps = {
  provider: IProviderConfig;
  integration?: IIntegration;
  onSubmit: (data: IntegrationFormData) => void;
  mode: 'create' | 'update';
  isChannelSupportPrimary?: boolean;
  hasOtherProviders?: boolean;
  isReadOnly?: boolean;
  agentOnboarding?: boolean;
  /** Agent identifier — only set during the agent-onboarding flow. */
  agentIdentifier?: string;
  /** Quickstart test subscriber for Telegram mobile `/start` deep links. */
  testSubscriberId?: string | null;
  onFormStateChange?: (formState: {
    isValid: boolean;
    errors: Record<string, unknown>;
    isDirty: boolean;
    /** Labels of the edited fields, as the form shows them. */
    changedFields: string[];
  }) => void;
  /** Passed to the Primary toggle: turning it on confirms and applies right away (manage drawer). */
  onRequestPrimary?: () => void;
  /** "manage": the sections of the manage drawer, for an existing integration. */
  layout?: 'default' | 'manage';
  /** Turns on the Quick setup / Manual layout in the create flow, for providers that have it. */
  setupLayout?: boolean;
  /** Slack's Quick setup, which creates the app and the integration on the server. */
  slackQuickSetup?: {
    /** The Slack app Novu created, once "Create app" has run. */
    appId?: string;
    /** The integration "Create app" made, with its identifier and environment. */
    integrationId?: string;
    integrationIdentifier?: string;
    environmentId?: string;
    isCreating: boolean;
    onCreateApp: (data: IntegrationFormData, configToken: string, appName: string) => void;
  };
  /** Microsoft Teams' Quick setup: Novu creates the Azure resources. Leave out where it isn't available. */
  msTeamsQuickSetup?: {
    /** The client ID of the app registration Novu created, once its credentials are saved. */
    appId?: string;
    health?: MsTeamsHealthCheckResult;
    isStarting: boolean;
    isStarted: boolean;
    /** True when the sign-in tab is gone and nothing was saved. */
    isStalled: boolean;
    onSetUpAzure: (data: IntegrationFormData) => void;
  };
  /** Microsoft Teams' Manual setup: "Deploy to Azure" saves the typed credentials on a new integration first. */
  msTeamsManualSetup?: {
    isDeploying: boolean;
    onDeployBot: (data: IntegrationFormData) => void;
  };
  /** WhatsApp's Quick setup: Meta's Embedded Signup. Leave out where it isn't available; only Manual shows then. */
  whatsAppQuickSetup?: {
    /** True once the signup finished and the credentials are saved on the server. */
    isConnected: boolean;
    /** True while a signup is being saved; a second one can't start until it ends. */
    isConnecting: boolean;
    connectedPhone?: string;
    completeSignup: (
      data: IntegrationFormData,
      completion: EmbeddedSignupCompletion
    ) => Promise<WhatsAppEmbeddedSignupResult>;
  };
};

const SUBSCRIBERS_DOCS_URL = 'https://docs.novu.co/platform/concepts/subscribers';
/** "Register each subscriber's APNs deviceTokens from your iOS app": the tip for a provider that sends to devices. */
function registerTokensTip(tokenName: string, appName: string): ReactNode {
  return (
    <>
      Register each subscriber’s {tokenName} <code className="font-code">deviceTokens</code> from your {appName} so Novu
      can reach their devices.
    </>
  );
}

/** How a subscriber's device tokens are set, in each push provider's integration docs. */
const PUSH_DEVICE_TOKENS_DOCS: Partial<Record<string, { url: string; tip: ReactNode }>> = {
  [PushProviderIdEnum.FCM]: {
    url: 'https://docs.novu.co/platform/integrations/push/fcm',
    tip: registerTokensTip('FCM', 'app'),
  },
  [PushProviderIdEnum.APNS]: {
    url: 'https://docs.novu.co/platform/integrations/push/apns',
    tip: registerTokensTip('APNs', 'iOS app'),
  },
  [PushProviderIdEnum.EXPO]: {
    url: 'https://docs.novu.co/platform/integrations/push/expo-push',
    tip: registerTokensTip('Expo push', 'app'),
  },
  [PushProviderIdEnum.OneSignal]: {
    url: 'https://docs.novu.co/platform/integrations/push/onesignal',
    tip: (
      <>
        Set each subscriber’s <code className="font-code">deviceTokens</code> from your app: their OneSignal external
        ID, or their player IDs on the player model.
      </>
    ),
  },
  // Novu skips push steps for subscribers without tokens on the integration, whatever the provider.
  [PushProviderIdEnum.PushWebhook]: {
    url: 'https://docs.novu.co/platform/integrations/push/push-webhook',
    tip: (
      <>
        Novu calls your endpoint only for subscribers with <code className="font-code">deviceTokens</code> on this
        integration, and passes them as <code className="font-code">target</code>. Set them from your app.
      </>
    ),
  },
};
const TEAMS_CONNECT_DOCS_URL = 'https://docs.novu.co/platform/integrations/chat/ms-teams-connect';
/** The TelegramConnectButton section of the Telegram integration docs: how subscribers link their chat. */
const TELEGRAM_CONNECT_DOCS_URL =
  'https://docs.novu.co/platform/integrations/chat/telegram#from-your-app-with-@novu/react';

function getSetupDuration(providerId: string, mode: ProviderSetupMode) {
  if (providerId === ChatProviderIdEnum.Telegram) return '~1 min';
  if (providerId === PushProviderIdEnum.APNS) return '~3 min';
  if (providerId === PushProviderIdEnum.EXPO) return '~1 min';
  if (providerId === EmailProviderIdEnum.SES) return '~4 min';
  if (providerId === EmailProviderIdEnum.CustomSMTP) return '~2 min';
  if (isGuidedSetupProvider(providerId)) return '~2 min';
  if (providerId === ChatProviderIdEnum.MsTeams) return mode === 'quick' ? '~4 min' : '~15 min';
  if (mode === 'quick') return '~2 min';

  return providerId === ChatProviderIdEnum.WhatsAppBusiness ? '~10 min' : '~5 min';
}

function resolveSetupMode({
  hasQuickSetup,
  isLocked,
  selected,
}: {
  hasQuickSetup: boolean;
  isLocked: boolean;
  selected: ProviderSetupMode;
}): ProviderSetupMode {
  if (!hasQuickSetup) return 'manual';
  if (isLocked) return 'quick';

  return selected;
}

/**
 * Why Primary can't be switched off, or undefined when it can: a channel keeps a primary, so the only provider on it
 * in its environment stays primary.
 */
function getPrimaryLockReason(
  integration: IIntegration | undefined,
  hasOtherProviders: boolean | undefined,
  environmentName: string | undefined
): string | undefined {
  if (!integration?.primary || hasOtherProviders) return undefined;

  const noun = channelNoun(integration.channel);
  const where = environmentName ? ` in ${environmentName}` : '';

  return `${integration.name} is the only ${noun} provider${where}, so it stays primary. Add another ${noun} provider${where} to make that one primary instead.`;
}

function generateSlug(name: string): string {
  return name
    ?.toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const GENERAL_FIELD_LABELS: Partial<Record<keyof IntegrationFormData, string>> = {
  name: 'Name',
  identifier: 'Identifier',
  active: 'Active Integration',
  primary: 'Primary Integration',
  rules: 'Conditions',
};

type DirtyFields = Partial<Record<string, unknown>>;

/** A field counts as edited when react-hook-form marked it, or anything nested in it, as dirty. */
function isDirtyValue(value: unknown): boolean {
  if (value === true) return true;
  if (Array.isArray(value)) return value.some(isDirtyValue);
  if (value && typeof value === 'object') return Object.values(value).some(isDirtyValue);

  return false;
}

/** What a provider's setup starts with, where it has a usual answer. */
function getSetupDefaultCredentials(providerId?: string): Record<string, string> {
  // APNs' setup starts on Production, as most device tokens come from TestFlight and App Store builds. A
  // string, as the form types it; the API turns it into the boolean the integration stores.
  if (providerId === PushProviderIdEnum.APNS) return { [CredentialsKeyEnum.Secure]: 'true' };
  if (providerId === EmailProviderIdEnum.CustomSMTP) return CUSTOM_SMTP_DEFAULT_CREDENTIALS;
  // Mailgun's API user is "api" for every account, so the setup doesn't ask for it.
  if (providerId === EmailProviderIdEnum.Mailgun) return { [CredentialsKeyEnum.User]: 'api' };

  return {};
}

/** The edited fields by the labels the form shows: "Name", or a credential's "API Key". */
function describeChangedFields(dirtyFields: DirtyFields, provider: IProviderConfig): string[] {
  const labels: string[] = [];
  const credentialLabel = (key: string) =>
    provider.credentials.find((credential) => credential.key === key)?.displayName ?? key;
  const configurationLabel = (key: string) =>
    provider.configurations?.flatMap((group) => group.configurations).find((configuration) => configuration.key === key)
      ?.displayName ?? key;

  for (const [field, value] of Object.entries(dirtyFields)) {
    if (!isDirtyValue(value)) continue;

    if ((field === 'credentials' || field === 'configurations') && value && typeof value === 'object') {
      const toLabel = field === 'credentials' ? credentialLabel : configurationLabel;
      for (const [key, nested] of Object.entries(value)) {
        if (isDirtyValue(nested)) labels.push(toLabel(key));
      }
      continue;
    }

    const label = GENERAL_FIELD_LABELS[field as keyof IntegrationFormData];
    if (label) labels.push(label);
  }

  return labels;
}

function toFormValues(integration: IIntegration): Omit<IntegrationFormData, 'check'> {
  return {
    name: integration.name,
    identifier: integration.identifier,
    active: integration.active,
    primary: integration.primary ?? false,
    credentials: integration.credentials as Record<string, string>,
    configurations: integration.configurations as Record<string, string>,
    environmentId: integration._environmentId,
    rules: integration.rules ?? null,
  };
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: long-standing per-provider settings form; splitting it is out of scope here
export function IntegrationSettings({
  provider,
  integration,
  onSubmit,
  mode,
  isChannelSupportPrimary,
  hasOtherProviders,
  isReadOnly,
  agentOnboarding,
  agentIdentifier,
  testSubscriberId,
  onFormStateChange,
  onRequestPrimary,
  setupLayout,
  slackQuickSetup,
  whatsAppQuickSetup,
  msTeamsQuickSetup,
  msTeamsManualSetup,
  layout = 'default',
}: IntegrationConfigurationProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentEnvironment } = useEnvironment();
  const { environments, defaultEnvironmentId } = useIntegrationFormEnvironments(mode);
  // Adding an integration to another environment from its drawer keeps its name and identifier, so the two match up.
  const linkedName = searchParams.get('name');
  const linkedIdentifier = searchParams.get('identifier');

  const isTrackingAvailable = useIsActivityTrackingAvailable();
  const form = useForm<IntegrationFormData>({
    mode: 'all',
    reValidateMode: 'onChange',
    defaultValues: integration
      ? toFormValues(integration)
      : {
          name: linkedName ?? provider?.displayName ?? '',
          identifier: linkedIdentifier ?? generateSlug(provider?.displayName ?? ''),
          active: true,
          primary: true,
          // Only the setup layout reads these; agent onboarding shows the plain form, which starts empty.
          credentials: {
            ...(setupLayout && !(agentOnboarding || searchParams.get('agent_onboarding') === 'true')
              ? getSetupDefaultCredentials(provider?.id)
              : {}),
            ...getNewIntegrationAuthCredentials(provider?.id),
          },
          // The email setup guides turn on activity tracking where it is available.
          // A string, as the form types it; the integration schema stores it as a boolean.
          configurations:
            setupLayout && hasGuidedActivityTracking(provider?.id) && isTrackingAvailable
              ? { [ACTIVITY_TRACKING_ENABLER]: 'true' }
              : {},
          environmentId: defaultEnvironmentId ?? '',
          rules: null,
        },
  });

  const { handleSubmit, control, setValue, formState } = form;

  // The Copilot can change the integration while its sheet is open: take the new values, keeping what the user changed,
  // so saving doesn't send the old ones back.
  const savedValuesKey = integration ? JSON.stringify(toFormValues(integration)) : undefined;
  const savedValuesRef = useRef(integration ? toFormValues(integration) : undefined);
  useEffect(() => {
    const saved = savedValuesRef.current;
    if (!integration || savedValuesKey === JSON.stringify(saved)) return;

    const next = toFormValues(integration);
    savedValuesRef.current = next;
    if (!saved) return;

    const values = mergeSavedValues(saved, form.getValues(), next) as IntegrationFormData;
    // The new saved values become the defaults, so the form stays dirty only with the user's own changes.
    form.reset(next);
    form.reset(values, { keepDefaultValues: true });
  }, [integration, savedValuesKey, form]);

  // A setup link opened cold mounts the form before the environments load, with no environment to connect in yet.
  useEffect(() => {
    if (mode === 'create' && defaultEnvironmentId && !form.getValues('environmentId')) {
      setValue('environmentId', defaultEnvironmentId);
    }
  }, [mode, defaultEnvironmentId, form, setValue]);

  const usesSetupLayout =
    mode === 'create' &&
    usesProviderSetupLayout(provider.id) &&
    !!setupLayout &&
    !(agentOnboarding || searchParams.get('agent_onboarding') === 'true');
  const [selectedSetupMode, setSetupMode] = useState<ProviderSetupMode>('quick');
  // Only providers with a Quick setup have the two modes; the rest set up one way.
  const hasQuickSetup = !!slackQuickSetup || !!whatsAppQuickSetup || !!msTeamsQuickSetup;
  /*
   * Firebase's and APNs' two modes both run in the browser: Quick setup uploads the key file, Manual pastes it.
   * Postmark's Quick setup reads the server and adds the delivery webhook; Manual leaves both to the user.
   */
  const hasLocalSetupModes =
    usesSetupLayout &&
    (provider.id === PushProviderIdEnum.FCM ||
      provider.id === PushProviderIdEnum.APNS ||
      provider.id === EmailProviderIdEnum.Postmark);
  // A number connected by Embedded Signup runs on Novu's Meta app. Credentials typed in Manual would be saved
  // onto that same integration and still resolve to Novu's app, so the mode stays on Quick setup from then on.
  const isSetupModeLocked = !!whatsAppQuickSetup?.isConnected;
  const hasSetupModeSwitch = (hasQuickSetup || hasLocalSetupModes) && !isSetupModeLocked;
  const setupMode = resolveSetupMode({
    hasQuickSetup: hasQuickSetup || hasLocalSetupModes,
    isLocked: isSetupModeLocked,
    selected: selectedSetupMode,
  });
  // Quick setup saves the credentials on the server, so the form is ready once that has happened.
  const isQuickSetupMode = usesSetupLayout && hasQuickSetup && setupMode === 'quick';
  const isQuickSetupDone = !!slackQuickSetup?.appId || !!whatsAppQuickSetup?.isConnected || !!msTeamsQuickSetup?.appId;
  const isFormReady = isQuickSetupMode ? isQuickSetupDone : formState.isValid;

  const changedFields = describeChangedFields(formState.dirtyFields, provider);
  // Joined so the effect runs when the list changes, not on every new dirtyFields object.
  const changedFieldsKey = changedFields.join('\n');
  // Not formState.isDirty: it compares the whole form to its defaults, and a credential field that mounts with no
  // value adds an undefined key to `credentials`, so `{}` stops matching and an untouched form reads as dirty.
  const hasChanges = Object.values(formState.dirtyFields).some(isDirtyValue);

  // Notify parent component of form state changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: changedFieldsKey stands in for changedFields
  useEffect(() => {
    if (onFormStateChange) {
      onFormStateChange({
        isValid: isFormReady,
        errors: formState.errors,
        isDirty: hasChanges,
        changedFields,
      });
    }
  }, [isFormReady, formState.errors, hasChanges, changedFieldsKey, onFormStateChange]);

  const name = useWatch({ control, name: 'name' });
  const environmentId = useWatch({ control, name: 'environmentId' });
  const identifier = useWatch({ control, name: 'identifier' });
  const active = useWatch({ control, name: 'active' });
  const rules = useWatch({ control, name: 'rules' });
  const selectedEnvironmentIdentifier = environments?.find((env) => env._id === environmentId)?.identifier;
  const authMethod = useWatch({ control, name: `credentials.${CredentialsKeyEnum.AuthMethod}` });
  const slackAppId = useWatch({ control, name: `credentials.${CredentialsKeyEnum.ApplicationId}` });
  const typedClientId = useWatch({ control, name: `credentials.${CredentialsKeyEnum.ClientId}` });
  const typedSecretKey = useWatch({ control, name: `credentials.${CredentialsKeyEnum.SecretKey}` });
  const typedTenantId = useWatch({ control, name: `credentials.${CredentialsKeyEnum.TenantId}` });
  const trackingEnabled = useWatch({ control, name: `configurations.${ACTIVITY_TRACKING_ENABLER}` });

  // The default values are read once, and the flags that make tracking available can load after that: turn the
  // switch on when they do, unless the user has already set it.
  const shouldDefaultTrackingOn = mode === 'create' && !!setupLayout && hasGuidedActivityTracking(provider.id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only when tracking becomes available
  useEffect(() => {
    if (!shouldDefaultTrackingOn || !isTrackingAvailable) return;
    if (form.getFieldState(`configurations.${ACTIVITY_TRACKING_ENABLER}`).isDirty) return;
    if (form.getValues(`configurations.${ACTIVITY_TRACKING_ENABLER}`) !== undefined) return;

    form.setValue(`configurations.${ACTIVITY_TRACKING_ENABLER}`, 'true');
  }, [isTrackingAvailable, shouldDefaultTrackingOn]);

  useEffect(() => {
    if (mode !== 'create') return;
    // A linked identifier stays until the name is changed, so it still matches the other environments.
    if (linkedIdentifier && name === linkedName) return;

    setValue('identifier', generateSlug(name));
  }, [name, mode, setValue, linkedIdentifier, linkedName]);

  const isDemo = integration && isDemoIntegration(integration.providerId);
  const isAgentOnboarding = agentOnboarding || searchParams.get('agent_onboarding') === 'true';
  const isSlackOnboarding = isAgentOnboarding && provider.id === ChatProviderIdEnum.Slack;
  const isWhatsAppOnboarding = isAgentOnboarding && provider.id === ChatProviderIdEnum.WhatsAppBusiness;
  const isTelegramProvider = provider.id === ChatProviderIdEnum.Telegram;
  const isToolWebhookProvider = provider.id === ToolProviderIdEnum.Webhook;
  // The BotFather paste helper is an onboarding affordance — once the integration
  // already has a saved bot token, the textarea and mobile QR card are noise
  // (and the "Auto-filled from the BotFather message above…" hint becomes
  // misleading), so hide all of it and fall back to the regular API token field.
  const telegramApiToken = integration?.credentials?.[CredentialsKeyEnum.ApiToken];
  const hasExistingTelegramToken =
    isTelegramProvider && typeof telegramApiToken === 'string' && telegramApiToken.trim().length > 0;
  const showTelegramPaste = isTelegramProvider && !isReadOnly && !hasExistingTelegramToken;
  // Picks the QR variant: agent flow when we already have agent + integration,
  // integration-store flow in the create flow where neither exists yet, none
  // otherwise (e.g. plain edit of a non-agent Telegram integration).
  const telegramMobileVariant = useMemo<TelegramCredentialsPasteMobileSetup | undefined>(() => {
    if (!showTelegramPaste) return undefined;

    if (isAgentOnboarding && integration?.identifier) {
      return { kind: 'agent', integrationIdentifier: integration.identifier, testSubscriberId };
    }

    // The phone path creates the integration with its own identifier, so it's off when one was passed in.
    if (mode === 'create' && !linkedIdentifier) return { kind: 'integration-store' };

    return undefined;
  }, [showTelegramPaste, isAgentOnboarding, integration?.identifier, mode, testSubscriberId, linkedIdentifier]);
  const handleSlackCredentialsPaste = useSlackCredentialsPasteFallback({
    control,
    setValue,
    isEnabled: isSlackOnboarding && !isReadOnly,
  });
  const handleWhatsAppCredentialsPaste = useWhatsAppCredentialsPasteFallback({
    control,
    setValue,
    isEnabled: isWhatsAppOnboarding && !isReadOnly,
  });
  const handleAgentOnboardingPaste = isWhatsAppOnboarding
    ? handleWhatsAppCredentialsPaste
    : handleSlackCredentialsPaste;

  const providerCredentials = useVisibleProviderCredentials({
    provider,
    integration,
    mode,
    environmentId,
    authMethod,
    isAgentOnboarding,
  });

  // The key field links to the provider's page for it; the guided and chat setups have their own steps for that.
  const apiKeyLink = getApiKeyLink(provider);

  const credentialFields = (
    <CredentialLinkProvider value={apiKeyLink}>
      {provider?.id === ChatProviderIdEnum.MsTeams && (
        <InlineToast
          variant="tip"
          className="mb-3"
          description="These credentials are only required for Bot App authentication and are not needed for incoming webhook functionality."
        />
      )}
      <div
        className={cn(
          'text-fg-subtle flex flex-col gap-2',
          layout !== 'manage' && 'border-neutral-alpha-200 bg-base mx-0 mt-0 rounded-lg border p-3'
        )}
      >
        {isSlackOnboarding && <SlackCredentialsPaste control={control} setValue={setValue} isReadOnly={isReadOnly} />}
        {isWhatsAppOnboarding && (
          <>
            <WhatsAppCredentialsPaste control={control} setValue={setValue} isReadOnly={isReadOnly} />
            <WhatsAppCredentialsValidator control={control} />
          </>
        )}
        {showTelegramPaste && (
          <TelegramCredentialsPaste
            control={control}
            setValue={setValue}
            isReadOnly={isReadOnly}
            mobileSetup={telegramMobileVariant}
          />
        )}
        {isToolWebhookProvider ? (
          <ToolWebhookSettings control={control} setValue={setValue} isReadOnly={isReadOnly} />
        ) : (
          <div
            onPasteCapture={handleAgentOnboardingPaste}
            className={cn('flex flex-col gap-2', layout === 'manage' && 'grid grid-cols-2 gap-3')}
          >
            {providerCredentials.map((credential) => (
              <div
                key={`${credential.key}-${integration?._id || 'no-id'}`}
                // Short text fields pair up two per row in the manage drawer; secrets and the rest take the full width.
                className={cn(
                  layout === 'manage' &&
                    (credential.type !== 'string' || isSecureCredential(credential)) &&
                    'col-span-2'
                )}
              >
                <CredentialSection
                  credential={
                    showTelegramPaste && credential.key === CredentialsKeyEnum.ApiToken
                      ? {
                          ...credential,
                          description: 'Auto-filled from the BotFather message above, or enter it manually.',
                        }
                      : credential
                  }
                  control={control}
                  isReadOnly={isReadOnly}
                  integrationId={integration?._id}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </CredentialLinkProvider>
  );

  const hasCredentialFields = !isDemo && (isToolWebhookProvider || providerCredentials.length > 0);

  // Secrets that work together (an access key ID and its secret) must change together, so the saved secrets stay
  // read-only and are replaced as a whole rather than one at a time; the plain settings beside them stay editable.
  // Held against the saved credentials it began on: saving brings new masks back, which ends the replacement.
  // Only the saved credentials count: a Copilot change to another setting keeps the replacement going.
  const savedCredentialsKey = JSON.stringify(integration?.credentials ?? {});
  const [replacingSavedCredentialsKey, setReplacingSavedCredentialsKey] = useState<string | null>(null);
  const isReplacingCredentials = replacingSavedCredentialsKey === savedCredentialsKey;
  // With no saved secret (Inbox has only a switch) every field is already editable, so there is nothing to replace.
  const hasSavedSecret = providerCredentials.some((credential) =>
    isMaskedSecret(integration?.credentials?.[credential.key as keyof IIntegration['credentials']])
  );
  // A replacement in progress keeps its Cancel and Verify when another authentication method changes the fields shown.
  const canReplaceCredentials =
    mode === 'update' &&
    !!integration &&
    !isToolWebhookProvider &&
    !isReadOnly &&
    (hasSavedSecret || isReplacingCredentials);
  const credentialPaths = providerCredentials.map((credential) => `credentials.${credential.key}` as const);
  const integrationEnvironment = environments?.find((env) => env._id === integration?._environmentId);
  const canVerifyCredentials = !!integration && !!integrationEnvironment && canVerifyIntegration(integration);
  const primaryLockReason = getPrimaryLockReason(integration, hasOtherProviders, integrationEnvironment?.name);

  const {
    mutate: verifyCredentials,
    isPending: isVerifyingCredentials,
    reset: resetVerification,
  } = useMutation({
    mutationFn: (credentials: Record<string, unknown>) => {
      if (!integration || !integrationEnvironment) throw new Error('The integration has no environment.');

      return testIntegrationConnection(integration._id, integrationEnvironment, credentials);
    },
    meta: { showError: false },
  });
  // Cancel during a check drops its result, so the answer for credentials that were thrown away never shows.
  const verificationRunRef = useRef(0);
  // Credentials that passed the check are saved straight away; the section stays locked until that finishes.
  const [isSavingVerifiedCredentials, setIsSavingVerifiedCredentials] = useState(false);
  const isCheckingCredentials = isVerifyingCredentials || isSavingVerifiedCredentials;

  // What the fields held when the replacement began: plain settings can be edited before it, and Cancel keeps those.
  const credentialsBeforeReplacingRef = useRef<Record<string, unknown>>({});

  const startReplacingCredentials = () => {
    credentialsBeforeReplacingRef.current = { ...form.getValues('credentials') };
    // A required secret has to be entered again; an optional one left empty keeps its saved value.
    for (const credential of providerCredentials) {
      const savedValue = integration?.credentials?.[credential.key as keyof IIntegration['credentials']];
      if (credential.required && isMaskedSecret(savedValue)) {
        setValue(`credentials.${credential.key}`, '', { shouldDirty: true, shouldValidate: false });
      }
    }
    setReplacingSavedCredentialsKey(savedCredentialsKey);
  };

  const cancelReplacingCredentials = () => {
    verificationRunRef.current += 1;
    resetVerification();
    // Every credential, not only the visible ones: switching Twilio's auth method while replacing hides the token.
    form.resetField('credentials');
    // Back to how the fields were before the replacement, not to the saved values: an unsaved sender address stays.
    for (const [key, value] of Object.entries(credentialsBeforeReplacingRef.current)) {
      const path = `credentials.${key}` as const;
      if (JSON.stringify(form.getValues(path) ?? null) !== JSON.stringify(value ?? null)) {
        setValue(path, value as string, { shouldDirty: true });
      }
    }
    setReplacingSavedCredentialsKey(null);
  };

  /** Compares values rather than dirty fields, which some inputs don't mark; a difference only means no auto-save. */
  const hasPendingChangesBesidesCredentials = () => {
    if (!integration) return false;
    const saved = toFormValues(integration);
    const current = form.getValues();

    return (Object.keys(saved) as Array<keyof typeof saved>).some(
      (key) => key !== 'credentials' && JSON.stringify(current[key] ?? null) !== JSON.stringify(saved[key] ?? null)
    );
  };

  const onVerifyCredentials = async () => {
    if (!(await form.trigger(credentialPaths))) return;

    const run = ++verificationRunRef.current;
    // Sent as Save sends them, so the check runs on what Save would store.
    verifyCredentials(cleanCredentials(form.getValues('credentials') ?? {}), {
      onSuccess: (result) => {
        if (run !== verificationRunRef.current) return;

        switch (result.status) {
          case IntegrationConnectionStatusEnum.VALID:
            // Saving goes through the whole form, so it only runs on its own when the credentials are all that changed:
            // other edits (pausing it, its routing rules) are saved only when Save changes is clicked.
            if (hasPendingChangesBesidesCredentials()) {
              showSuccessToast('Save changes to apply them with your other changes.', 'Credentials verified');
              break;
            }
            // Saved as Save changes saves, so its checks, toast and closing the drawer all apply.
            setIsSavingVerifiedCredentials(true);
            void handleSubmit(onSubmit)().finally(() => setIsSavingVerifiedCredentials(false));
            break;
          case IntegrationConnectionStatusEnum.INVALID:
            showErrorToast(result.message, 'Verification failed');
            break;
          case IntegrationConnectionStatusEnum.UNREACHABLE:
            showWarningToast(result.message, 'Provider unreachable');
            break;
          case IntegrationConnectionStatusEnum.UNSUPPORTED:
            showWarningToast(
              `${provider.displayName} credentials can't be checked yet. Save changes to use them without a check.`,
              'Verification not available'
            );
            break;
          default:
            showWarningToast(result.message, "Couldn't verify these credentials");
        }
      },
      onError: () => {
        if (run === verificationRunRef.current) showErrorToast("Couldn't verify the credentials. Try again.");
      },
    });
  };

  const replaceCredentialsAction = !canReplaceCredentials ? undefined : isReplacingCredentials ? (
    <>
      <LinkButton
        type="button"
        variant="gray"
        size="sm"
        className="text-label-xsmall-plus"
        onClick={cancelReplacingCredentials}
      >
        Cancel
      </LinkButton>
      {canVerifyCredentials &&
        (isCheckingCredentials ? (
          <output className="text-label-xsmall-plus text-fg-disabled inline-flex items-center gap-1">
            <VerifyingIndicator />
            {isSavingVerifiedCredentials ? 'Saving…' : 'Verifying…'}
          </output>
        ) : (
          <LinkButton
            type="button"
            variant="black"
            size="sm"
            className="text-label-xsmall-plus"
            onClick={onVerifyCredentials}
          >
            Verify
          </LinkButton>
        ))}
    </>
  ) : (
    <LinkButton
      type="button"
      variant="black"
      size="sm"
      className="text-label-xsmall-plus"
      leadingIcon={RiRefreshLine}
      onClick={startReplacingCredentials}
    >
      Replace credentials
    </LinkButton>
  );

  if (layout === 'manage') {
    return (
      <Form {...form}>
        <FormRoot
          id={`integration-configuration-form-${provider.id}`}
          onSubmit={handleSubmit(onSubmit)}
          className="flex flex-col gap-3"
        >
          <ProviderDeprecationNotice provider={provider} />
          {isDemo && (
            <InlineToast
              variant="warning"
              title="Demo Integration"
              description={`This is a demo ${provider.channel.toLowerCase()} integration intended for testing purposes only. It is limited to 300 notifications per month.`}
            />
          )}
          <SettingsSection
            title="General settings"
            defaultOpen
            summary={[
              active ? 'Active' : 'Inactive',
              formatConditionsCount(countIntegrationConditions(rules, integration?.conditions)),
              identifier,
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            <GeneralSettings
              layout="manage"
              onRequestPrimary={onRequestPrimary}
              control={control}
              setValue={setValue}
              mode={mode}
              isReadOnly={isReadOnly}
              hidePrimarySelector={!isChannelSupportPrimary}
              disabledPrimaryReason={primaryLockReason}
              configurations={provider.configurations}
              integrationId={integration?._id}
              isDemo={isDemo}
              provider={provider}
              formData={form.getValues()}
              onAutoConfigureSuccess={(updatedIntegration) => {
                setValue('configurations', updatedIntegration.configurations as Record<string, string>);
                setValue('credentials', updatedIntegration.credentials as Record<string, string>);
                setValue('name', updatedIntegration.name);
                setValue('identifier', updatedIntegration.identifier);
                setValue('active', updatedIntegration.active);
                setValue('primary', updatedIntegration.primary ?? false);
              }}
              conditions={
                <IntegrationConditionsDrawer
                  trigger="row"
                  providerName={provider.displayName}
                  control={control}
                  setValue={setValue}
                  legacyConditions={integration?.conditions}
                  isReadOnly={isReadOnly}
                />
              }
            />
          </SettingsSection>
          {hasCredentialFields && (
            <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
              <SettingsSection
                title={`${provider.displayName} credentials`}
                defaultOpen
                action={replaceCredentialsAction}
              >
                {canReplaceCredentials ? (
                  <CredentialsReplacementProvider
                    value={{
                      isReplacing: isReplacingCredentials,
                      isVerifying: isReplacingCredentials && isCheckingCredentials,
                      isSaving: isReplacingCredentials && isSavingVerifiedCredentials,
                      providerName: provider.displayName,
                    }}
                  >
                    {credentialFields}
                  </CredentialsReplacementProvider>
                ) : (
                  credentialFields
                )}
              </SettingsSection>
            </Protect>
          )}
        </FormRoot>
      </Form>
    );
  }

  if (usesSetupLayout) {
    const isTelegram = provider.id === ChatProviderIdEnum.Telegram;
    const isWhatsApp = provider.id === ChatProviderIdEnum.WhatsAppBusiness;
    const isMsTeams = provider.id === ChatProviderIdEnum.MsTeams;
    const isCustomSmtp = provider.id === EmailProviderIdEnum.CustomSMTP;
    const guidedSetupProviderId = isGuidedSetupProvider(provider.id) ? provider.id : undefined;
    const pushDeviceTokens = guidedSetupProviderId ? PUSH_DEVICE_TOKENS_DOCS[provider.id] : undefined;

    const generalSettings = (
      <GeneralSettings
        control={control}
        setValue={setValue}
        mode={mode}
        isReadOnly={isReadOnly}
        hidePrimarySelector={!isChannelSupportPrimary}
        disabledPrimaryReason={primaryLockReason}
        // Activity tracking is step 3 of the guided setups, so it isn't repeated here; the rest stays.
        configurations={
          guidedSetupProviderId
            ? provider.configurations?.filter((group) => group.groupType !== 'inboundWebhook')
            : provider.configurations
        }
        integrationId={integration?._id}
        isDemo={isDemo}
        provider={provider}
        formData={form.getValues()}
      />
    );

    return (
      <Form {...form}>
        <FormRoot
          id={`integration-configuration-form-${provider.id}`}
          onSubmit={async (event) => {
            // The create flow reads the mode to know whether Novu adds the delivery webhook.
            if (!isQuickSetupMode) {
              return handleSubmit((data) => onSubmit(hasLocalSetupModes ? { ...data, setupMode } : data))(event);
            }

            // Quick setup already saved the credentials on the server; only the general settings are left to check.
            event.preventDefault();
            if (await form.trigger(['name', 'identifier'])) onSubmit({ ...form.getValues(), credentials: {} });
          }}
          className="flex flex-col gap-5 p-5"
        >
          <ProviderDeprecationNotice provider={provider} replaceOnNavigate />
          <SetupEnvironment environment={environments?.find((environment) => environment._id === environmentId)} />
          <SetupCard
            title={`Set up ${isMsTeams ? 'Microsoft Teams' : provider.displayName}`}
            duration={getSetupDuration(provider.id, setupMode)}
            // Telegram has one way to set up: its token field takes the token or the whole BotFather message.
            mode={hasSetupModeSwitch ? setupMode : undefined}
            onModeChange={hasSetupModeSwitch ? setSetupMode : undefined}
            footer={
              <>
                {pushDeviceTokens ? (
                  <SetupTip>
                    {pushDeviceTokens.tip}{' '}
                    <a href={pushDeviceTokens.url} target="_blank" rel="noopener noreferrer" className="underline">
                      Read docs
                    </a>
                    .
                  </SetupTip>
                ) : guidedSetupProviderId && provider.channel === ChannelTypeEnum.SMS ? (
                  <SetupTip>
                    {provider.id === SmsProviderIdEnum.GenericSms ? (
                      <>
                        Novu sends each subscriber’s <code className="font-code">phone</code> to your endpoint as{' '}
                        <code className="font-code">to</code>.
                      </>
                    ) : provider.id === SmsProviderIdEnum.SNS ? (
                      <>
                        Novu texts each subscriber’s <code className="font-code">phone</code>, which SNS takes only in
                        E.164 format, such as <code className="font-code">+14155550132</code>.
                      </>
                    ) : (
                      <>
                        Novu texts each subscriber’s <code className="font-code">phone</code>.
                      </>
                    )}{' '}
                    Set it when you create or identify subscribers.{' '}
                    <a href={SUBSCRIBERS_DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline">
                      Read docs
                    </a>
                    .
                  </SetupTip>
                ) : guidedSetupProviderId || isCustomSmtp ? (
                  <SetupTip>
                    {provider.id === EmailProviderIdEnum.EmailWebhook ? (
                      <>
                        Novu sends each subscriber’s <code className="font-code">email</code> to your endpoint as the
                        recipient.
                      </>
                    ) : (
                      <>
                        Novu emails each subscriber’s <code className="font-code">email</code>.
                      </>
                    )}{' '}
                    Set it when you create or identify subscribers.{' '}
                    <a href={SUBSCRIBERS_DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline">
                      Read docs
                    </a>
                    .
                  </SetupTip>
                ) : isMsTeams ? (
                  <SetupTip>
                    Add <code className="font-code">&lt;MsTeamsConnectButton /&gt;</code> to your app so subscribers can
                    connect their Teams workspace.{' '}
                    <a href={TEAMS_CONNECT_DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline">
                      Read docs
                    </a>
                    .
                  </SetupTip>
                ) : isWhatsApp ? (
                  <SetupTip>
                    Novu messages each subscriber’s <code className="font-code">phone</code>. Set it when you create or
                    identify subscribers.{' '}
                    <a href={SUBSCRIBERS_DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline">
                      Read docs
                    </a>
                    .
                  </SetupTip>
                ) : isTelegram ? (
                  <SetupTip>
                    Add <code className="font-code">&lt;TelegramConnectButton /&gt;</code> to your app so subscribers
                    can link their Telegram chat.{' '}
                    <a href={TELEGRAM_CONNECT_DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline">
                      Read docs
                    </a>
                    .
                  </SetupTip>
                ) : // Slack's setup steps end with adding the Connect button, so it needs no tip.
                null}
                {provider.docReference && <SetupDocsLink href={provider.docReference} />}
              </>
            }
          >
            {guidedSetupProviderId && (
              <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
                <GuidedCredentialsSetup
                  providerId={guidedSetupProviderId}
                  provider={provider}
                  credentials={providerCredentials}
                  control={control}
                  setValue={setValue}
                  environmentName={environments?.find((environment) => environment._id === environmentId)?.name}
                  isTrackingAvailable={isTrackingAvailable}
                  isTrackingEnabled={Boolean(trackingEnabled) && trackingEnabled !== 'false'}
                  setupMode={setupMode}
                  isReadOnly={isReadOnly}
                />
              </Protect>
            )}
            {isCustomSmtp && (
              <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
                <CustomSmtpSetup
                  credentials={providerCredentials}
                  control={control}
                  setValue={setValue}
                  isReadOnly={isReadOnly}
                />
              </Protect>
            )}
            {isTelegram && (
              <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
                <TelegramQuickSetup
                  control={control}
                  setValue={setValue}
                  environment={environments?.find((environment) => environment._id === environmentId)}
                  isReadOnly={isReadOnly}
                  allowPhoneSetup={!linkedIdentifier}
                />
              </Protect>
            )}
            {isMsTeams &&
              (msTeamsQuickSetup && setupMode === 'quick' ? (
                <MsTeamsQuickSetup
                  appId={msTeamsQuickSetup.appId}
                  health={msTeamsQuickSetup.health}
                  isStarting={msTeamsQuickSetup.isStarting}
                  isStarted={msTeamsQuickSetup.isStarted}
                  isStalled={msTeamsQuickSetup.isStalled}
                  canStart={!isReadOnly && !!name?.trim()}
                  appName={name?.trim() ?? ''}
                  onSetUpAzure={() => msTeamsQuickSetup.onSetUpAzure(form.getValues())}
                />
              ) : (
                <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
                  <MsTeamsManualSetup
                    appId={typeof typedClientId === 'string' ? typedClientId : undefined}
                    appName={name?.trim() ?? ''}
                    canDeploy={!isReadOnly && !!name?.trim() && !!typedClientId && !!typedSecretKey && !!typedTenantId}
                    isDeploying={!!msTeamsManualSetup?.isDeploying}
                    onDeployBot={() => msTeamsManualSetup?.onDeployBot(form.getValues())}
                    credentialFields={
                      <div className="flex flex-col gap-3">
                        {providerCredentials
                          // Where the admin lands after consent; optional, and editable later in the drawer.
                          .filter((credential) => credential.key !== CredentialsKeyEnum.RedirectUrl)
                          .map((credential) => (
                            <CredentialSection
                              key={credential.key}
                              credential={credential}
                              control={control}
                              isReadOnly={isReadOnly}
                              integrationId={integration?._id}
                            />
                          ))}
                      </div>
                    }
                  />
                </Protect>
              ))}
            {isWhatsApp &&
              (whatsAppQuickSetup && setupMode === 'quick' ? (
                <WhatsAppQuickSetup
                  isConnected={whatsAppQuickSetup.isConnected}
                  connectedPhone={whatsAppQuickSetup.connectedPhone}
                  isConnecting={whatsAppQuickSetup.isConnecting}
                  canConnect={!isReadOnly && !!name?.trim()}
                  completeSignup={(completion) => whatsAppQuickSetup.completeSignup(form.getValues(), completion)}
                />
              ) : (
                <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
                  <WhatsAppManualSetup
                    credentialFields={
                      <div className="flex flex-col gap-3">
                        {providerCredentials.map((credential) => (
                          <CredentialSection
                            key={credential.key}
                            credential={credential}
                            control={control}
                            isReadOnly={isReadOnly}
                            integrationId={integration?._id}
                          />
                        ))}
                        <CredentialsTestSend
                          providerId={provider.id}
                          providerName={provider.displayName}
                          control={control}
                          requiredKeys={providerCredentials
                            .filter((credential) => credential.required)
                            .map((credential) => credential.key)}
                        />
                      </div>
                    }
                  />
                </Protect>
              ))}
            {slackQuickSetup &&
              (setupMode === 'quick' ? (
                <SlackQuickSetup
                  appId={slackQuickSetup.appId}
                  isCreating={slackQuickSetup.isCreating}
                  canCreate={!isReadOnly && !!name?.trim()}
                  onCreateApp={(configToken, appName) =>
                    slackQuickSetup.onCreateApp(form.getValues(), configToken, appName)
                  }
                  createdIntegrationId={slackQuickSetup.integrationId}
                  createdIntegrationIdentifier={slackQuickSetup.integrationIdentifier}
                  createdEnvironmentId={slackQuickSetup.environmentId}
                  isInCurrentEnvironment={
                    !slackQuickSetup.environmentId || slackQuickSetup.environmentId === currentEnvironment?._id
                  }
                  integrationIdentifier={identifier}
                  applicationIdentifier={selectedEnvironmentIdentifier}
                />
              ) : (
                <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
                  <SlackManualSetup
                    appId={slackAppId}
                    integrationIdentifier={identifier}
                    applicationIdentifier={selectedEnvironmentIdentifier}
                    credentialFields={
                      <div className="flex flex-col gap-3">
                        {providerCredentials
                          // The redirect URL is optional and the manifest already sets Novu's callback.
                          .filter((credential) => credential.key !== CredentialsKeyEnum.RedirectUrl)
                          .map((credential) => (
                            <CredentialSection
                              key={credential.key}
                              credential={credential}
                              control={control}
                              isReadOnly={isReadOnly}
                              integrationId={integration?._id}
                            />
                          ))}
                      </div>
                    }
                  />
                </Protect>
              ))}
          </SetupCard>
          <AdvancedSettings>
            {generalSettings}
            <IntegrationConditionsDrawer
              control={control}
              setValue={setValue}
              legacyConditions={integration?.conditions}
              isReadOnly={isReadOnly}
            />
          </AdvancedSettings>
        </FormRoot>
      </Form>
    );
  }

  return (
    <Form {...form}>
      <FormRoot
        id={`integration-configuration-form-${provider.id}`}
        onSubmit={handleSubmit(onSubmit)}
        className="flex flex-col"
      >
        <ProviderDeprecationNotice provider={provider} replaceOnNavigate={mode === 'create'} />
        <div className="flex items-center justify-between gap-2 p-3">
          <Label className="text-sm" htmlFor="environmentId">
            Environment
          </Label>
          <div className={cn('w-full', mode === 'update' ? 'max-w-[160px]' : 'max-w-[260px]')}>
            <EnvironmentDropdown
              className="w-full shadow-none"
              disabled={mode === 'update' || isReadOnly}
              currentEnvironment={environments?.find((env) => env._id === environmentId)}
              data={environments}
              onChange={(value) => {
                const env = environments?.find((env) => env.name === value);

                if (env) {
                  setValue('environmentId', env._id);
                }
              }}
            />
          </div>
        </div>
        {!isAgentOnboarding && (
          <Accordion type="single" collapsible defaultValue="layout" className="p-3">
            <AccordionItem value="layout">
              <AccordionTrigger>
                <div className="flex items-center gap-1 text-xs">
                  <RiInputField className="text-feature size-5" />
                  General Settings
                </div>
              </AccordionTrigger>
              <AccordionContent>
                <GeneralSettings
                  control={control}
                  setValue={setValue}
                  mode={mode}
                  isReadOnly={isReadOnly}
                  hidePrimarySelector={!isChannelSupportPrimary}
                  disabledPrimaryReason={primaryLockReason}
                  configurations={provider.configurations}
                  integrationId={integration?._id}
                  isDemo={isDemo}
                  provider={provider}
                  formData={form.getValues()}
                  onAutoConfigureSuccess={(updatedIntegration) => {
                    // Update form with the new integration data
                    setValue('configurations', updatedIntegration.configurations as Record<string, string>);
                    setValue('credentials', updatedIntegration.credentials as Record<string, string>);
                    setValue('name', updatedIntegration.name);
                    setValue('identifier', updatedIntegration.identifier);
                    setValue('active', updatedIntegration.active);
                    setValue('primary', updatedIntegration.primary ?? false);
                  }}
                />
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        )}

        {isDemo && (
          <div className="p-3">
            <InlineToast
              variant={'warning'}
              title="Demo Integration"
              description={`This is a demo ${provider?.channel.toLowerCase()} integration intended for testing purposes only. It is limited to 300 notifications per month.${
                provider?.channel === ChannelTypeEnum.EMAIL
                  ? ' You can only send emails from it to the email address you are logged in with.'
                  : ''
              }`}
            />
          </div>
        )}

        {!isDemo &&
          !isAgentOnboarding &&
          ((integration && integration.channel === ChannelTypeEnum.IN_APP && !integration.connected) ||
            provider?.docReference) && (
            <div className="p-3">
              {integration && integration.channel === ChannelTypeEnum.IN_APP && !integration.connected ? (
                <InlineToast
                  variant={'tip'}
                  title="Integrate in less than 4 minutes"
                  ctaLabel="Get started"
                  onCtaClick={() => navigate(`${ROUTES.INBOX_EMBED}?environmentId=${integration._environmentId}`)}
                />
              ) : (
                provider?.docReference && (
                  <InlineToast
                    variant={'tip'}
                    title="Configure Integration"
                    description="To learn more about how to configure your integration, please refer to the documentation."
                    ctaLabel="View Guide"
                    onCtaClick={() => {
                      window.open(provider.docReference ?? '', '_blank');
                    }}
                  />
                )
              )}
            </div>
          )}

        {hasCredentialFields && (
          <div className="p-3">
            <Protect condition={(has) => has({ permission: PermissionsEnum.INTEGRATION_WRITE }) && !isReadOnly}>
              <Accordion type="single" collapsible defaultValue="credentials">
                <AccordionItem value="credentials">
                  <AccordionTrigger>
                    <div className="flex items-center gap-1 text-xs">
                      <RiInputField className="text-feature size-5" />
                      Delivery Provider Credentials
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>{credentialFields}</AccordionContent>
                </AccordionItem>
              </Accordion>
            </Protect>
          </div>
        )}

        {!isAgentOnboarding && (
          <IntegrationConditionsDrawer
            control={control}
            setValue={setValue}
            legacyConditions={integration?.conditions}
            isReadOnly={isReadOnly}
          />
        )}
      </FormRoot>
    </Form>
  );
}
