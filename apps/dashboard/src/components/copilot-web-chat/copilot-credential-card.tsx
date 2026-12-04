import type { AgentApprovalPart } from '@novu/js';
import { ChannelTypeEnum, ENDPOINT_TYPES, type IIntegration } from '@novu/shared';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SubscriberCredentialsProviderId } from '@/api/subscriber-credentials';
import { Button } from '@/components/primitives/button';
import { Input } from '@/components/primitives/input';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { getProviderDisplayName } from '@/components/subscribers/credentials/build-credential-groups';
import { CredentialVisibilityToggle } from '@/components/subscribers/credentials/credential-visibility-toggle';
import { IS_CLOUD } from '@/config';
import { useEnvironment } from '@/context/environment/hooks';
import { useCopilotSettings } from '@/hooks/use-copilot-settings';
import { useCreateChannelEndpoint } from '@/hooks/use-create-channel-endpoint';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { useUpdateSubscriberCredentials } from '@/hooks/use-update-subscriber-credentials';
import { describeCopilotChange } from './copilot-approval';
import {
  type CopilotCredentialRequest,
  type CredentialSaveState,
  describeCredentialDecision,
  describeCredentialFormBlocker,
  getCredentialCopy,
  getCredentialIntegrations,
  getCredentialSaveState,
  isValidCredentialValue,
  pickInitialIntegration,
  readCredentialRequest,
  runCredentialSave,
  subscribeCredentialSaves,
} from './copilot-credential';
import { useCopilotWebChat } from './copilot-web-chat-context';

/**
 * The approval card of `request_subscriber_credential`: a masked form for a push token or a chat webhook URL. The
 * dashboard saves the value with the user's own session, then approves, so the value never enters the chat or reaches
 * the Copilot, which only reads back that it is set. Skip rejects, and nothing is saved.
 */
export function CopilotCredentialCard({ part }: { part: AgentApprovalPart }) {
  const { currentEnvironment } = useEnvironment();
  const saveState = useCredentialSaveState(part.approvalId);
  const isStillPending = useIsStillPending(part.state);
  const change = describeCopilotChange(part, undefined, currentEnvironment?.name);

  if (part.state !== 'pending') {
    return (
      <p className="text-xs leading-4 text-text-soft">
        {describeCredentialDecision(part.state, saveState)}: {change}.
      </p>
    );
  }

  // Once the value is saved, the card only approves; it needs no form or integrations.
  if (saveState === 'saved') {
    return (
      <CredentialCardFrame
        title={change}
        approvalId={part.approvalId}
        canSkip={false}
        action={<ContinueButton approvalId={part.approvalId} />}
      >
        <p className="text-xs leading-4 text-text-soft">Saved. Continue so the Copilot can check it.</p>
      </CredentialCardFrame>
    );
  }

  return <PendingCredentialCard part={part} change={change} saveState={saveState} isStillPending={isStillPending} />;
}

function useCredentialSaveState(approvalId: string) {
  return useSyncExternalStore(subscribeCredentialSaves, () => getCredentialSaveState(approvalId));
}

/**
 * Whether the request still waits for the user, read when a save settles. A new message expires it meanwhile, and an
 * approve then would fail and unlock the composer mid-turn; a closed popover leaves the card on Continue instead.
 */
function useIsStillPending(state: AgentApprovalPart['state']): () => boolean {
  const pending = useRef(false);

  useEffect(() => {
    pending.current = state === 'pending';

    return () => {
      pending.current = false;
    };
  }, [state]);

  return useCallback(() => pending.current, []);
}

/**
 * Whether edits from Copilot are on, failing closed: the card saves before any check the turn makes, so it waits for
 * the setting on Cloud, where it exists.
 */
function useCopilotEditsEnabled(): boolean | 'loading' | 'error' {
  const { data, isError, settings } = useCopilotSettings();
  if (!IS_CLOUD || data) return settings.editsEnabled;

  return isError ? 'error' : 'loading';
}

function PendingCredentialCard({
  part,
  change,
  saveState,
  isStillPending,
}: {
  part: AgentApprovalPart;
  change: string;
  saveState: CredentialSaveState | undefined;
  isStillPending: () => boolean;
}) {
  const { currentEnvironment } = useEnvironment();
  const { integrations, isError } = useFetchIntegrations();
  const editsEnabled = useCopilotEditsEnabled();
  const request = readCredentialRequest(part.input);
  const channel = request?.channel;
  const options = useMemo(
    () => (channel ? getCredentialIntegrations(integrations, currentEnvironment?._id, channel) : []),
    [channel, integrations, currentEnvironment?._id]
  );

  if (!request) {
    return (
      <CredentialCardFrame title={change} approvalId={part.approvalId}>
        <p className="text-xs leading-4 text-text-soft">This request doesn't name a subscriber and a channel.</p>
      </CredentialCardFrame>
    );
  }

  const blocker = describeCredentialFormBlocker({
    request,
    editsEnabled,
    integrations: integrations ? 'loaded' : isError ? 'error' : 'loading',
    hasOptions: options.length > 0,
    environmentName: currentEnvironment?.name,
  });
  // A save that started before a blocker appeared keeps its form until it settles.
  if (blocker && saveState !== 'saving') {
    return (
      <CredentialCardFrame title={change} approvalId={part.approvalId}>
        <p className="text-xs leading-4 text-text-soft">{blocker}</p>
      </CredentialCardFrame>
    );
  }

  return (
    <CredentialForm
      approvalId={part.approvalId}
      title={change}
      request={request}
      options={options}
      isSaving={saveState === 'saving'}
      isStillPending={isStillPending}
    />
  );
}

/** Approves a request whose value is already saved. */
function ContinueButton({ approvalId }: { approvalId: string }) {
  const { respondToApproval, pendingApprovalId } = useCopilotWebChat();

  return (
    <Button
      type="button"
      size="2xs"
      variant="primary"
      mode="filled"
      disabled={pendingApprovalId === approvalId}
      onClick={() => void respondToApproval(approvalId, 'approved')}
    >
      Continue
    </Button>
  );
}

function CredentialForm({
  approvalId,
  title,
  request,
  options,
  isSaving,
  isStillPending,
}: {
  approvalId: string;
  title: string;
  request: CopilotCredentialRequest;
  options: IIntegration[];
  /** A save of this approval is running, perhaps started before the popover was reopened. */
  isSaving: boolean;
  isStillPending: () => boolean;
}) {
  const inputId = useId();
  const { respondToApproval, pendingApprovalId } = useCopilotWebChat();
  const saveCredential = useSaveCredential();
  const [selectedId, setSelectedId] = useState<string>();
  const [value, setValue] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string>();

  const integration =
    options.find((option) => option._id === selectedId) ?? pickInitialIntegration(options, request.providerId);
  const providerName = integration ? getProviderDisplayName(integration.providerId) : undefined;
  const copy = getCredentialCopy(request.channel, providerName);
  const isResponding = isSaving || pendingApprovalId === approvalId;

  const save = async () => {
    if (!integration) {
      setError('Pick the integration to save it to.');

      return;
    }
    if (!isValidCredentialValue(request.channel, value)) {
      setError(copy.invalid);

      return;
    }

    setError(undefined);
    try {
      const saved = await runCredentialSave(approvalId, () => saveCredential(request, integration, value.trim()));
      if (!saved) return;
    } catch {
      // A toast, not an inline error: the popover may have closed meanwhile, unmounting this form.
      showErrorToast(`Couldn't save the ${copy.noun} for ${request.subscriberId}.`);

      return;
    }
    // The card now shows Continue, which this approve skips when the request expired or the popover closed meanwhile.
    // It reports its own failure and leaves the card pending, so Continue can send it again.
    if (isStillPending()) await respondToApproval(approvalId, 'approved');
  };

  return (
    <CredentialCardFrame
      title={title}
      providerName={providerName}
      approvalId={approvalId}
      busy={isSaving}
      action={
        <Button
          type="button"
          size="2xs"
          variant="primary"
          mode="filled"
          disabled={isResponding}
          onClick={() => void save()}
        >
          {copy.save}
        </Button>
      }
    >
      {(options.length > 1 || (options.length === 1 && !integration)) && (
        <div className="flex flex-wrap gap-1">
          {options.map((option) => (
            <Button
              key={option._id}
              type="button"
              size="2xs"
              variant="secondary"
              mode={option._id === integration?._id ? 'filled' : 'outline'}
              disabled={isSaving}
              onClick={() => setSelectedId(option._id)}
            >
              {option.name}
            </Button>
          ))}
        </div>
      )}
      <label htmlFor={inputId} className="text-xs leading-4 text-text-sub">
        {copy.label}
      </label>
      <Input
        id={inputId}
        size="xs"
        type={visible ? 'text' : 'password'}
        // "off" doesn't stop browsers offering a saved password in a password field; these do.
        autoComplete="new-password"
        data-1p-ignore
        data-lpignore="true"
        spellCheck={false}
        placeholder={copy.placeholder}
        value={value}
        disabled={isSaving}
        hasError={!!error}
        onChange={(event) => setValue(event.target.value)}
        inlineTrailingNode={
          <CredentialVisibilityToggle
            visible={visible}
            onToggle={() => setVisible((current) => !current)}
            ariaLabel={copy.noun}
          />
        }
      />
      <p className="text-xs leading-4 text-text-soft">
        {describeFormHint({ error, isSaving, hasIntegration: !!integration, providerId: request.providerId })}
      </p>
    </CredentialCardFrame>
  );
}

function describeFormHint({
  error,
  isSaving,
  hasIntegration,
  providerId,
}: {
  error?: string;
  isSaving: boolean;
  hasIntegration: boolean;
  providerId?: string;
}): string {
  if (error) return error;
  if (isSaving) return 'Saving…';
  if (!hasIntegration && providerId) {
    return `This form can't save to a ${getProviderDisplayName(providerId)} integration here. Pick another, or add it on the subscriber's page.`;
  }

  return 'The dashboard saves it. It never goes through the chat.';
}

/** The card around the form: what will change, the provider, and Skip beside the form's own action. */
function CredentialCardFrame({
  title,
  providerName,
  approvalId,
  busy = false,
  canSkip = true,
  action,
  children,
}: {
  title: string;
  providerName?: string;
  approvalId: string;
  busy?: boolean;
  canSkip?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { respondToApproval, pendingApprovalId } = useCopilotWebChat();
  const isResponding = busy || pendingApprovalId === approvalId;

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-stroke-soft bg-bg-weak p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium leading-4 text-text-strong">{title}</p>
        {providerName && <span className="shrink-0 text-xs leading-4 text-text-soft">{providerName}</span>}
      </div>
      {children}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canSkip && (
          <Button
            type="button"
            size="2xs"
            variant="secondary"
            mode="ghost"
            disabled={isResponding}
            onClick={() => void respondToApproval(approvalId, 'denied')}
          >
            Skip
          </Button>
        )}
        {action}
      </div>
    </div>
  );
}

/** Saves the value as the Credentials tab does: a push token joins the subscriber's tokens, a webhook is an endpoint. */
function useSaveCredential() {
  const { updateSubscriberCredentials } = useUpdateSubscriberCredentials();
  const { createChannelEndpoint } = useCreateChannelEndpoint();

  return async (request: CopilotCredentialRequest, integration: IIntegration, value: string) => {
    if (request.channel === ChannelTypeEnum.PUSH) {
      await updateSubscriberCredentials({
        subscriberId: request.subscriberId,
        providerId: integration.providerId as SubscriberCredentialsProviderId,
        integrationIdentifier: integration.identifier,
        credentials: { deviceTokens: [value] },
        mode: 'append',
      });

      return;
    }

    await createChannelEndpoint({
      subscriberId: request.subscriberId,
      integrationIdentifier: integration.identifier,
      type: ENDPOINT_TYPES.WEBHOOK,
      endpoint: { url: value },
    });
  };
}
