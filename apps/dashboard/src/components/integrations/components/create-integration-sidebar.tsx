import { ChatProviderIdEnum, CopilotPageEnum, EmailProviderIdEnum } from '@novu/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { autoConfigureIntegration, getIntegrations, slackQuickSetup, updateIntegration } from '@/api/integrations';
import { useRegisterCopilotPageView } from '@/components/copilot-web-chat';
import { useEnvironment } from '@/context/environment/hooks';
import { useCreateIntegration } from '@/hooks/use-create-integration';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { showErrorToast, showSuccessToast, showWarningToast } from '../../../components/primitives/sonner-helpers';
import { useSetPrimaryIntegration } from '../../../hooks/use-set-primary-integration';
import { QueryKeys } from '../../../utils/query-keys';
import { buildRoute, ROUTES } from '../../../utils/routes';
import { Button } from '../../primitives/button';
import { UnsavedChangesAlertDialog } from '../../unsaved-changes-alert-dialog';
import { IntegrationFormData, type NewWebhookSecretState, type QuickSetupResult } from '../types';
import { AddProviderPicker, type ChannelFilter } from './add-provider-picker';
import { useCustomSmtpCreated } from './hooks/use-custom-smtp-created';
import { useIntegrationList } from './hooks/use-integration-list';
import { useIntegrationPrimaryModal } from './hooks/use-integration-primary-modal';
import { useIsActivityTrackingAvailable } from './hooks/use-is-activity-tracking-available';
import { useMsTeamsStoreSetup } from './hooks/use-msteams-store-setup';
import { useSidebarNavigationManager } from './hooks/use-sidebar-navigation-manager';
import { useWhatsAppStoreSignup } from './hooks/use-whatsapp-store-signup';
import { IntegrationSettings } from './integration-settings';
import { IntegrationSheet } from './integration-sheet';
import { SelectPrimaryIntegrationModal } from './modals/select-primary-integration-modal';
import { ProviderSetupFooter } from './provider-setup-layout';
import { ConnectedTestSendView, type CreatedIntegration } from './test-send-step';
import { handleIntegrationError } from './utils/handle-integration-error';
import {
  ACTIVITY_TRACKING_ENABLER,
  cleanCredentials,
  getTestSendKind,
  type TestSendKind,
  tracksDeliveryAfterCreate,
  usesProviderSetupLayout,
} from './utils/helpers';

const SIGNING_KEY = 'inboundWebhookSigningKey';

/** "manual": the user chose to add the webhook by hand (Postmark's Manual setup), so Novu didn't try. */
type DeliveryWebhookOutcome = 'added' | 'unsigned' | 'failed' | 'manual';

/** What is left for the user to do in the provider when Novu couldn't finish delivery tracking itself. */
function getTrackingWarning(outcome: DeliveryWebhookOutcome, providerName: string) {
  if (outcome === 'manual') {
    return `Copy the webhook URL from the integration and add it in ${providerName}, with the secret header, to track delivery.`;
  }

  return outcome === 'unsigned'
    ? `Novu added the webhooks but couldn’t read the signing key. Add it on the integration so ${providerName}’s events are verified.`
    : `Copy the webhook URL from the integration and add it in ${providerName} to track delivery.`;
}

/** The integration the form just created, and what creating would otherwise have done right away. */
type CreatedState = {
  integration: CreatedIntegration;
  finish: () => void;
  /**
   * Opens the integration from the test step with whatever `finish` would have handed over, such as a generated
   * webhook secret the integration only returns masked. Left out, the integration just opens.
   */
  openSettings?: () => void;
};

/** Runs `finish` now, or keeps it for Done when the sheet stays open on the provider's test send. */
function finishOrHold(
  created: CreatedState,
  testSendKind: TestSendKind | undefined,
  hold: (created: CreatedState) => void
) {
  if (testSendKind) hold(created);
  else created.finish();
}

/** What the sheet shows instead of the form once the integration exists, for a provider with a test send. */
function getConnectedTestSend(provider: { id: string; displayName: string } | undefined, created?: CreatedState) {
  const kind = getTestSendKind(provider?.id);
  if (!provider || !created || !kind) return undefined;

  return {
    kind,
    providerName: provider.displayName,
    integration: created.integration,
    onDone: created.finish,
    onOpenSettings: created.openSettings,
  };
}

function isTrackingOn(data: IntegrationFormData) {
  const value = data.configurations?.[ACTIVITY_TRACKING_ENABLER];

  return Boolean(value) && value !== 'false';
}

/**
 * Tells the Copilot which provider's connect form is open: a filter, since no integration exists yet. The setup
 * drawer has its own footer actions, so the Ask Copilot pill stays out of the way while it is open.
 */
function useCopilotProviderView(isOpened: boolean, providerId: string | undefined) {
  useRegisterCopilotPageView(CopilotPageEnum.INTEGRATIONS, {
    viewing: isOpened && providerId ? { filters: { provider: providerId } } : undefined,
    overSheet: isOpened,
    hideLauncher: isOpened,
  });
}

/**
 * A Copilot setup link's environment, the picker's channel chip, and the name and identifier an integration's drawer
 * passes to add it to another environment, kept in the URL so they survive opening a provider and going back.
 * `search` is the query string to carry onto those navigations.
 */
function useConnectDrawerSearch() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { state } = useLocation();
  const linkedEnvironmentId = searchParams.get('environmentId');
  const channel = searchParams.get('channel');
  const linkedName = searchParams.get('name');
  const linkedIdentifier = searchParams.get('identifier');
  const keptParams = new URLSearchParams({
    ...(linkedEnvironmentId && { environmentId: linkedEnvironmentId }),
    ...(channel && { channel }),
    ...(linkedName && { name: linkedName }),
    ...(linkedIdentifier && { identifier: linkedIdentifier }),
  }).toString();

  const onChannelChange = (nextChannel: ChannelFilter) => {
    setSearchParams(
      (params) => {
        if (nextChannel === 'all') {
          params.delete('channel');
        } else {
          params.set('channel', nextChannel);
        }

        return params;
      },
      // Keep the router state, which holds where the back arrow returns to.
      { replace: true, state }
    );
  };

  return { search: keptParams ? `?${keptParams}` : '', channel, onChannelChange };
}

export type CreateIntegrationSidebarProps = {
  isOpened: boolean;
};

/** Router state for opening the form from an integration's drawer, so the back arrow returns to it. */
export type ConnectReturnState = { returnToIntegrationId?: string };

export function CreateIntegrationSidebar({ isOpened }: CreateIntegrationSidebarProps) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const returnToIntegrationId = (state as ConnectReturnState | null)?.returnToIntegrationId;
  const { providerId } = useParams();
  const { search, channel, onChannelChange: handleChannelChange } = useConnectDrawerSearch();

  const { mutateAsync: createIntegration, isPending } = useCreateIntegration();
  const { mutateAsync: setPrimaryIntegration, isPending: isSettingPrimary } = useSetPrimaryIntegration();
  const [formState, setFormState] = useState({ isValid: true, errors: {} as Record<string, unknown>, isDirty: false });
  const [showUnsavedDialog, setShowUnsavedDialog] = useState(false);
  const [isSheetOpen, setIsSheetOpen] = useState(isOpened);
  const [isAddingWebhook, setIsAddingWebhook] = useState(false);

  const handleIntegrationSelect = (integrationId: string) => {
    // The router state carries where the back arrow returns to, so it survives picking another provider.
    navigate(buildRoute(ROUTES.INTEGRATIONS_CONNECT_PROVIDER, { providerId: integrationId }) + search, {
      replace: true,
      state,
    });
  };

  const handleBack = () => {
    navigate(ROUTES.INTEGRATIONS_CONNECT + search, { replace: true, state });
  };

  const { selectedIntegration, step, searchQuery, setSearchQuery, onIntegrationSelect, onBack } =
    useSidebarNavigationManager({
      isOpened,
      initialProviderId: providerId,
      onIntegrationSelect: handleIntegrationSelect,
      onBack: handleBack,
    });

  // Opened from an integration's drawer to add it to another environment: the back arrow returns to that integration.
  // "Pick a different provider" still opens the picker.
  const handleHeaderBack = returnToIntegrationId
    ? () =>
        navigate(buildRoute(ROUTES.INTEGRATIONS_UPDATE, { integrationId: returnToIntegrationId }), { replace: true })
    : onBack;

  const { catalogProviders } = useIntegrationList();
  const provider = catalogProviders.find((providerItem) => providerItem.id === (selectedIntegration || providerId));

  useCopilotProviderView(isOpened, provider?.id);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { environments } = useEnvironment();
  const usesSetupLayout = step === 'configure' && usesProviderSetupLayout(provider?.id);
  const isTrackingAvailable = useIsActivityTrackingAvailable();
  const customSmtpCreated = useCustomSmtpCreated(provider?.id, usesSetupLayout);

  /**
   * The integration "Create app" made, with the environment it lives in. "Connect provider" then saves the
   * rest of the form onto it, and a retry after a failed Slack call reuses it.
   */
  const [quickSetupResult, setQuickSetupResult] = useState<QuickSetupResult>();
  /** Bumped on every reset, so a reply from an abandoned setup can tell it is stale and do nothing. */
  const setupAttemptRef = useRef(0);

  /**
   * The integration the form just created, for providers with a test send: the sheet stays open on the test step,
   * and `finish` is what creating would otherwise have done right away (close, say how it went, go on).
   */
  const [created, setCreated] = useState<CreatedState>();
  const testSendKind = getTestSendKind(provider?.id);

  // A new provider, or going back to the list, starts a fresh setup.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the provider or step changes.
  useEffect(() => {
    setupAttemptRef.current += 1;
    setQuickSetupResult(undefined);
    setCreated(undefined);
  }, [provider?.id, step]);

  const refreshIntegrations = () => {
    queryClient.invalidateQueries({ queryKey: [QueryKeys.fetchIntegrations] });
    queryClient.invalidateQueries({ queryKey: [QueryKeys.fetchWorkflow] });
  };

  const { mutate: createSlackApp, isPending: isCreatingSlackApp } = useMutation({
    mutationFn: async ({
      data,
      configToken,
      appName,
    }: {
      data: IntegrationFormData;
      configToken: string;
      appName: string;
    }) => {
      const attempt = setupAttemptRef.current;
      const isCurrent = () => attempt === setupAttemptRef.current;
      // Once the integration exists, it stays in the environment it was created in.
      const environmentId = quickSetupResult?.environmentId ?? data.environmentId;
      const environment = environments?.find((env) => env._id === environmentId);
      if (!provider || !environment) throw new Error('Pick an environment first.');

      // Reuse the integration from an earlier attempt, so a retry doesn't create a second one.
      let integrationId = quickSetupResult?.integrationId;
      let integrationIdentifier = quickSetupResult?.integrationIdentifier;
      if (!integrationId) {
        const created = await createIntegration({
          providerId: provider.id,
          channel: provider.channel,
          credentials: {},
          configurations: data.configurations,
          name: data.name,
          identifier: data.identifier,
          // Paused until setup finishes: an unfinished one with no credentials mustn't take over sends.
          // "Connect provider" then saves the form's own Active setting.
          active: false,
          _environmentId: environment._id,
          rules: data.rules ?? null,
        });
        integrationId = created.data._id;
        integrationIdentifier = created.data.identifier;
        if (isCurrent()) setQuickSetupResult({ integrationId, environmentId: environment._id, integrationIdentifier });
      }

      const { appId } = await slackQuickSetup(integrationId, { configToken, appName }, environment);

      return { attempt, result: { integrationId, environmentId: environment._id, integrationIdentifier, appId } };
    },
    onSuccess: ({ attempt, result }) => {
      refreshIntegrations();
      // The user moved on to another provider meanwhile: the Slack integration stays, but this sheet isn't its.
      if (attempt !== setupAttemptRef.current) return;
      setQuickSetupResult(result);
      showSuccessToast('Slack app created. Its credentials are saved.');
    },
    onError: (error: unknown) =>
      showErrorToast(error instanceof Error ? error.message : "Couldn't create the Slack app. Try again."),
  });

  const whatsAppSignup = useWhatsAppStoreSignup({
    enabled: usesSetupLayout,
    provider,
    environments,
    quickSetupResult,
    setQuickSetupResult,
    setupAttemptRef,
    createIntegration,
    onSaved: refreshIntegrations,
  });
  const msTeamsSetup = useMsTeamsStoreSetup({
    enabled: usesSetupLayout,
    provider,
    environments,
    quickSetupResult,
    setQuickSetupResult,
    setupAttemptRef,
    createIntegration,
    onSaved: refreshIntegrations,
  });

  /** Saves the general settings, and any credentials typed in Manual, onto the integration "Create app" made. */
  const { mutate: finishQuickSetup, isPending: isFinishingQuickSetup } = useMutation({
    mutationFn: async ({ integrationId, data }: { integrationId: string; data: IntegrationFormData }) => {
      const environment = environments?.find((env) => env._id === quickSetupResult?.environmentId);
      if (!environment) throw new Error('The integration has no environment.');

      const typedCredentials = cleanCredentials(data.credentials);
      const hasTypedCredentials = Object.keys(typedCredentials ?? {}).length > 0;
      /*
       * Quick setup saved credentials this form never loaded, and saving credentials replaces them all. So the typed
       * ones go on top of the saved ones; the API sends secrets back as masks and swaps each mask for the stored secret.
       */
      const savedCredentials = hasTypedCredentials
        ? (await getIntegrations({ environment })).find((item) => item._id === integrationId)?.credentials
        : undefined;
      const credentials = { ...savedCredentials, ...typedCredentials };

      return updateIntegration(
        integrationId,
        {
          name: data.name,
          identifier: data.identifier,
          active: data.active,
          configurations: data.configurations,
          rules: data.rules ?? null,
          ...(hasTypedCredentials && { credentials, check: false }),
        },
        environment
      );
    },
    onSuccess: (_updated, { integrationId, data }) => {
      refreshIntegrations();
      showSuccessToast(`${provider?.displayName ?? 'Integration'} connected`);
      // A quick setup with a test send (WhatsApp) stays open on it, like a provider the form creates.
      finishOrHold(
        {
          integration: {
            integrationId,
            integrationIdentifier: data.identifier ?? quickSetupResult?.integrationIdentifier ?? '',
            environmentId: quickSetupResult?.environmentId ?? data.environmentId,
          },
          finish: () => {
            setIsSheetOpen(false);
            navigate(ROUTES.INTEGRATIONS);
          },
        },
        testSendKind,
        setCreated
      );
    },
    onError: (error: unknown) => handleIntegrationError(error, 'update'),
  });

  useEffect(() => {
    if (isOpened && step === 'select') {
      const timeoutId = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);

      return () => clearTimeout(timeoutId);
    }
  }, [isOpened, step]);

  // While the user is on the Telegram configure step, the sidebar shows a QR
  // mobile-setup card. If the visitor completes setup on their phone, the
  // public consume endpoint creates a new Telegram integration server-side.
  // We detect that creation by snapshotting the set of existing Telegram
  // integration ids on first paint and watching for a new one to appear.
  const isTelegramCreateStep = provider?.id === ChatProviderIdEnum.Telegram && step === 'configure';
  const initialTelegramIdsRef = useRef<Set<string> | null>(null);
  const hasHandledAutoConnectRef = useRef<boolean>(false);

  // Reset the snapshot whenever the user leaves the Telegram configure step so
  // re-entering the flow takes a fresh baseline (instead of treating already
  // existing integrations as freshly created).
  useEffect(() => {
    if (!isTelegramCreateStep) {
      initialTelegramIdsRef.current = null;
      hasHandledAutoConnectRef.current = false;
    }
  }, [isTelegramCreateStep]);

  const { integrations } = useFetchIntegrations({
    refetchInterval: isTelegramCreateStep ? 3000 : undefined,
  });

  useEffect(() => {
    if (!isTelegramCreateStep || !integrations) return;

    if (initialTelegramIdsRef.current === null) {
      initialTelegramIdsRef.current = new Set(
        integrations
          .filter((integration) => integration.providerId === ChatProviderIdEnum.Telegram)
          .map((integration) => integration._id)
      );

      return;
    }

    if (hasHandledAutoConnectRef.current) return;

    const newOne = integrations.find(
      (integration) =>
        integration.providerId === ChatProviderIdEnum.Telegram && !initialTelegramIdsRef.current?.has(integration._id)
    );

    if (newOne) {
      // Latch immediately so a refetch firing before unmount can't replay the
      // toast + navigate for the same newly-detected integration.
      hasHandledAutoConnectRef.current = true;
      showSuccessToast('Telegram bot connected from your phone');
      // Direct close (skip `useUnsavedChangesAlertDialog`) — the user explicitly
      // opted into the mobile flow, so confirming "discard changes" is noisy.
      const finish = () => {
        setIsSheetOpen(false);
        navigate(buildRoute(ROUTES.INTEGRATIONS_UPDATE, { integrationId: newOne._id }));
      };

      // The sheet stays on the test step for the bot the phone connected; Done then opens it as before.
      finishOrHold(
        {
          integration: {
            integrationId: newOne._id,
            integrationIdentifier: newOne.identifier,
            environmentId: newOne._environmentId,
          },
          finish,
        },
        testSendKind,
        setCreated
      );
    }
  }, [isTelegramCreateStep, integrations, navigate, testSendKind]);
  const {
    isPrimaryModalOpen,
    setIsPrimaryModalOpen,
    pendingData,
    handleSubmitWithPrimaryCheck,
    handlePrimaryConfirm,
    existingPrimaryIntegration,
    isChannelSupportPrimary,
  } = useIntegrationPrimaryModal({
    onSubmit: handleCreateIntegration,
    integrations,
    channel: provider?.channel,
    mode: 'create',
  });

  async function handleCreateIntegration(data: IntegrationFormData) {
    if (!provider) return;

    if (quickSetupResult) {
      if (!isFinishingQuickSetup) finishQuickSetup({ integrationId: quickSetupResult.integrationId, data });

      return;
    }

    try {
      const integration = await createIntegration({
        providerId: provider.id,
        channel: provider.channel,
        credentials: cleanCredentials(data.credentials),
        configurations: data.configurations,
        name: data.name,
        identifier: data.identifier,
        active: data.active,
        _environmentId: data.environmentId,
        rules: data.rules ?? null,
      });

      if (data.primary && isChannelSupportPrimary && data.active && !data.rules) {
        await setPrimaryIntegration({ integrationId: integration.data._id });
      }

      // With a test send the sheet stays open on it, and closing waits for Done.
      // The form made this one, so the watch for a bot connected from a phone leaves it alone.
      hasHandledAutoConnectRef.current = true;
      const createdIntegration: CreatedIntegration = {
        integrationId: integration.data._id,
        integrationIdentifier: integration.data.identifier,
        environmentId: data.environmentId,
      };
      const finishWith = (finish: () => void, openSettings?: () => void) =>
        finishOrHold({ integration: createdIntegration, finish, openSettings }, testSendKind, setCreated);

      if (usesSetupLayout && tracksDeliveryAfterCreate(provider.id) && isTrackingAvailable && isTrackingOn(data)) {
        const webhook =
          data.setupMode === 'manual' ? 'manual' : await addDeliveryWebhook(integration.data._id, data.environmentId);
        const reportTracking = (opensIntegration: boolean) => {
          setIsSheetOpen(false);
          reportDeliveryTracking(webhook, integration.data._id, data.configurations?.[SIGNING_KEY], opensIntegration);
        };
        // Leaving the test step for the integration's settings still says how tracking went and hands over the secret.
        finishWith(
          () => reportTracking(false),
          () => reportTracking(true)
        );

        return;
      }

      showSuccessToast(customSmtpCreated.createdMessage);
      void customSmtpCreated.reportLogin(integration.data);

      finishWith(() => {
        setIsSheetOpen(false);
        navigate(ROUTES.INTEGRATIONS);
      });
    } catch (error: unknown) {
      handleIntegrationError(error, 'create');
    }
  }

  /**
   * Says how delivery tracking ended up and opens the integration where there is a webhook URL left to add. A Manual
   * setup's generated secret goes along, since the integration only returns it masked.
   */
  function reportDeliveryTracking(
    webhook: DeliveryWebhookOutcome,
    integrationId: string,
    generatedSecret?: string,
    /** Open the integration even when nothing is left to do there: the user asked for its settings. */
    opensIntegration = false
  ) {
    const providerName = provider?.displayName ?? 'Provider';
    const state: NewWebhookSecretState | undefined =
      webhook === 'manual' && generatedSecret
        ? { newWebhookSecret: { integrationId, value: generatedSecret } }
        : undefined;
    const openIntegration = () => navigate(buildRoute(ROUTES.INTEGRATIONS_UPDATE, { integrationId }), { state });

    if (webhook === 'added') {
      showSuccessToast(`${providerName} connected. Delivery tracking is on.`);
      if (opensIntegration) openIntegration();
      else navigate(ROUTES.INTEGRATIONS);

      return;
    }

    // The integration's drawer shows the URL to add in the provider: by choice, or because Novu couldn't.
    const show = webhook === 'manual' ? showSuccessToast : showWarningToast;
    show(getTrackingWarning(webhook, providerName), `${providerName} connected`);
    openIntegration();
  }

  /**
   * Has Novu add the delivery webhook in the provider with the saved API key. "failed" when it couldn't;
   * "unsigned" when the webhook is there but the key that verifies its events isn't saved (Mailgun, whose setup
   * leaves the signing key to Novu to read).
   */
  async function addDeliveryWebhook(integrationId: string, environmentId: string): Promise<DeliveryWebhookOutcome> {
    const environment = environments?.find((env) => env._id === environmentId);
    // SES tracking is wired by hand in AWS (a configuration set and an SNS topic), so there is nothing to add.
    if (!environment || provider?.id === EmailProviderIdEnum.SES) return 'failed';

    setIsAddingWebhook(true);
    try {
      const result = await autoConfigureIntegration(integrationId, environment);
      if (!result.success) return 'failed';

      const hasSigningKey = !!result.integration?.configurations?.[SIGNING_KEY];

      return provider?.id === EmailProviderIdEnum.Mailgun && !hasSigningKey ? 'unsigned' : 'added';
    } catch {
      return 'failed';
    } finally {
      setIsAddingWebhook(false);
      refreshIntegrations();
    }
  }

  // Sync sheet open state with isOpened prop
  useEffect(() => {
    setIsSheetOpen(isOpened);
  }, [isOpened]);

  const handleClose = () => {
    // Only check for unsaved changes if we're on the configure step (form is visible)
    if (step === 'configure' && formState.isDirty && !isPending && !isSettingPrimary) {
      setShowUnsavedDialog(true);

      return;
    }

    setIsSheetOpen(false);
    navigate(ROUTES.INTEGRATIONS);
  };

  const handleProceedClose = () => {
    setShowUnsavedDialog(false);
    setIsSheetOpen(false);
    navigate(ROUTES.INTEGRATIONS);
  };

  const handleCancelClose = () => {
    setShowUnsavedDialog(false);
  };

  // The integration exists: the sheet is on its test send, and closing it is the same as Done.
  const connected = getConnectedTestSend(provider, created);
  if (connected) {
    return (
      // biome-ignore lint/complexity/noUselessFragments: a fragment like the form below, so the sheet itself stays mounted across the switch.
      <>
        <IntegrationSheet
          isOpened={isSheetOpen}
          onClose={connected.onDone}
          provider={provider}
          mode="create"
          step={step}
          // No Back: the integration exists, and going back would drop what Done still has to hand over.
        >
          <ConnectedTestSendView {...connected} />
        </IntegrationSheet>
      </>
    );
  }

  return (
    <>
      <IntegrationSheet
        isOpened={isSheetOpen}
        onClose={handleClose}
        provider={provider}
        mode="create"
        step={step}
        onBack={handleHeaderBack}
      >
        {step === 'select' ? (
          <AddProviderPicker
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            searchInputRef={searchInputRef}
            onProviderSelect={onIntegrationSelect}
            channel={channel}
            onChannelChange={handleChannelChange}
          />
        ) : provider ? (
          <>
            <div className="scrollbar-custom flex-1 overflow-y-auto">
              <IntegrationSettings
                isChannelSupportPrimary={isChannelSupportPrimary}
                provider={provider}
                onSubmit={handleSubmitWithPrimaryCheck}
                mode="create"
                onFormStateChange={setFormState}
                setupLayout={usesSetupLayout}
                slackQuickSetup={
                  usesSetupLayout && provider.id === ChatProviderIdEnum.Slack
                    ? {
                        appId: quickSetupResult?.appId,
                        integrationId: quickSetupResult?.integrationId,
                        integrationIdentifier: quickSetupResult?.integrationIdentifier,
                        environmentId: quickSetupResult?.environmentId,
                        isCreating: isCreatingSlackApp,
                        onCreateApp: (data, configToken, appName) => createSlackApp({ data, configToken, appName }),
                      }
                    : undefined
                }
                whatsAppQuickSetup={whatsAppSignup.quickSetup}
                msTeamsQuickSetup={msTeamsSetup.quickSetup}
                msTeamsManualSetup={msTeamsSetup.manualSetup}
              />
            </div>
            {usesSetupLayout ? (
              <ProviderSetupFooter
                onPickDifferentProvider={onBack}
                onCancel={handleClose}
                formId={`integration-configuration-form-${provider.id}`}
                isSubmitting={isPending || isSettingPrimary || isFinishingQuickSetup || isAddingWebhook}
                canSubmit={
                  formState.isValid &&
                  !isCreatingSlackApp &&
                  !whatsAppSignup.isConnecting &&
                  !msTeamsSetup.isStarting &&
                  !isFinishingQuickSetup
                }
              />
            ) : (
              <div className="bg-background flex justify-end gap-2 border-t p-3">
                <Button
                  type="submit"
                  variant="secondary"
                  form={`integration-configuration-form-${provider.id}`}
                  isLoading={isPending || isSettingPrimary}
                  size="xs"
                  disabled={!formState.isValid}
                >
                  Create Integration
                </Button>
              </div>
            )}
          </>
        ) : null}
      </IntegrationSheet>

      <SelectPrimaryIntegrationModal
        isOpen={isPrimaryModalOpen}
        onOpenChange={setIsPrimaryModalOpen}
        onConfirm={handlePrimaryConfirm}
        currentPrimaryName={existingPrimaryIntegration?.name}
        newPrimaryName={pendingData?.name ?? ''}
        isLoading={isPending || isSettingPrimary}
      />

      <UnsavedChangesAlertDialog show={showUnsavedDialog} onCancel={handleCancelClose} onProceed={handleProceedClose} />
    </>
  );
}
