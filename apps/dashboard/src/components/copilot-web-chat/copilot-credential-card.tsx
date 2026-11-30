import type { AgentApprovalPart } from '@novu/js';
import { ChannelTypeEnum, ENDPOINT_TYPES, type IIntegration } from '@novu/shared';
import { type ReactNode, useId, useMemo, useState } from 'react';
import type { SubscriberCredentialsProviderId } from '@/api/subscriber-credentials';
import { Button } from '@/components/primitives/button';
import { Input } from '@/components/primitives/input';
import { getProviderDisplayName } from '@/components/subscribers/credentials/build-credential-groups';
import { CredentialVisibilityToggle } from '@/components/subscribers/credentials/credential-visibility-toggle';
import { useEnvironment } from '@/context/environment/hooks';
import { useCreateChannelEndpoint } from '@/hooks/use-create-channel-endpoint';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { useUpdateSubscriberCredentials } from '@/hooks/use-update-subscriber-credentials';
import { describeCopilotChange } from './copilot-approval';
import {
  type CopilotCredentialRequest,
  getCredentialCopy,
  getCredentialIntegrations,
  isValidCredentialValue,
  pickInitialIntegration,
  readCredentialRequest,
} from './copilot-credential';
import { useCopilotWebChat } from './copilot-web-chat-context';

/**
 * The approval card of `request_subscriber_credential`: a masked form for a push token or a chat webhook URL. The
 * dashboard saves the value with the user's own session, then approves, so the value never enters the chat or reaches
 * the Copilot, which only reads back that it is set. Skip rejects, and nothing is saved.
 */
export function CopilotCredentialCard({ part }: { part: AgentApprovalPart }) {
  const { currentEnvironment } = useEnvironment();
  const { integrations } = useFetchIntegrations();
  const request = readCredentialRequest(part.input);
  const channel = request?.channel;
  const options = useMemo(
    () => (channel ? getCredentialIntegrations(integrations, currentEnvironment?._id, channel) : []),
    [channel, integrations, currentEnvironment?._id]
  );
  const change = describeCopilotChange(part, undefined, currentEnvironment?.name);

  if (part.state !== 'pending') {
    // "Not saved", not "Skipped": a request the user left unanswered by sending a new message expires as denied.
    return (
      <p className="text-xs leading-4 text-text-soft">
        {part.state === 'approved' ? 'Saved' : 'Not saved'}: {change}.
      </p>
    );
  }

  if (!request || options.length === 0) {
    const kind = channel === ChannelTypeEnum.CHAT ? 'chat' : 'push';

    return (
      <CredentialCardFrame title={change} approvalId={part.approvalId}>
        <p className="text-xs leading-4 text-text-soft">
          {request
            ? `${currentEnvironment?.name ?? 'This environment'} has no active ${kind} integration that takes one. Connect one in Integrations first.`
            : "This request doesn't name a subscriber and a channel."}
        </p>
      </CredentialCardFrame>
    );
  }

  return <CredentialForm approvalId={part.approvalId} title={change} request={request} options={options} />;
}

function CredentialForm({
  approvalId,
  title,
  request,
  options,
}: {
  approvalId: string;
  title: string;
  request: CopilotCredentialRequest;
  options: IIntegration[];
}) {
  const inputId = useId();
  const { respondToApproval, pendingApprovalId } = useCopilotWebChat();
  const saveCredential = useSaveCredential();
  const [selectedId, setSelectedId] = useState<string>();
  const [value, setValue] = useState('');
  const [visible, setVisible] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // Set once the value is stored, so a retry after a failed approval doesn't add the token twice.
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();

  const integration =
    options.find((option) => option._id === selectedId) ?? pickInitialIntegration(options, request.providerId);
  const providerName = integration ? getProviderDisplayName(integration.providerId) : undefined;
  const copy = getCredentialCopy(request.channel, providerName);
  const isResponding = isSaving || pendingApprovalId === approvalId;

  const save = async () => {
    if (!integration) return;
    if (!saved && !isValidCredentialValue(request.channel, value)) {
      setError(copy.invalid);

      return;
    }

    setIsSaving(true);
    setError(undefined);
    try {
      if (!saved) {
        await saveCredential(request, integration, value.trim());
        setSaved(true);
        setValue('');
      }
      await respondToApproval(approvalId, 'approved');
    } catch {
      setError(saved ? "Saved, but the Copilot didn't get the answer. Try again." : "Couldn't save it. Try again.");
    } finally {
      setIsSaving(false);
    }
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
      {options.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {options.map((option) => (
            <Button
              key={option._id}
              type="button"
              size="2xs"
              variant="secondary"
              mode={option._id === integration?._id ? 'filled' : 'outline'}
              disabled={isSaving || saved}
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
        autoComplete="off"
        spellCheck={false}
        placeholder={copy.placeholder}
        value={value}
        disabled={isSaving || saved}
        hasError={!!error}
        onChange={(event) => setValue(event.target.value)}
        inlineTrailingNode={
          <CredentialVisibilityToggle
            visible={visible}
            onToggle={() => setVisible((current) => !current)}
            ariaLabel={copy.label.toLowerCase()}
          />
        }
      />
      <p className="text-xs leading-4 text-text-soft">
        {error ?? 'The dashboard saves it. It never goes through the chat.'}
      </p>
    </CredentialCardFrame>
  );
}

/** The card around the form: what will change, the provider, and Skip beside the form's own action. */
function CredentialCardFrame({
  title,
  providerName,
  approvalId,
  busy = false,
  action,
  children,
}: {
  title: string;
  providerName?: string;
  approvalId: string;
  busy?: boolean;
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
