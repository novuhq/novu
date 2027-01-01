import { buildAgentConnectionIdentifier, ChatProviderIdEnum, type ICredentials, type IEnvironment } from '@novu/shared';
import { type ReactNode, useMemo, useState } from 'react';
import { RiArrowRightUpLine, RiLoopLeftLine } from 'react-icons/ri';
import type { AgentIntegrationLink, AgentResponse } from '@/api/agents';
import { listChannelConnections } from '@/api/channel-connections';
import { generateConnectOAuthUrl } from '@/api/integrations';
import { useConnectSubscriber } from '@/components/connect/connect-subscriber-provider';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { API_HOSTNAME } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import {
  AgentConnectedDetailsShell,
  DetailSection,
  FieldSkeleton,
  ReadOnlyField,
  SectionLinkButton,
} from './agent-connected-details-shell';

type SlackAgentConnectedDetailsProps = {
  agent: AgentResponse;
  integrationLink: AgentIntegrationLink;
  canRemoveIntegration: boolean;
  onRequestRemoveIntegration?: () => void;
  isRemovingIntegration?: boolean;
  /**
   * True when the integration connected during this session and we just transitioned in from the
   * setup guide — drives the one-shot celebration so the "success" moment carries over instead of
   * being dropped when the setup card animates away.
   */
  justConnected?: boolean;
};

const MANAGE_SLACK_APP_BASE_URL = 'https://api.slack.com/apps';

function buildWebhookUrl(agentId: string, integrationIdentifier: string): string {
  const baseUrl = (API_HOSTNAME ?? 'https://api.novu.co').replace(/\/$/, '');

  return `${baseUrl}/v1/agents/${agentId}/webhook/${integrationIdentifier}`;
}

export function SlackAgentConnectedDetails({
  agent,
  integrationLink,
  canRemoveIntegration,
  onRequestRemoveIntegration,
  isRemovingIntegration,
  justConnected = false,
}: SlackAgentConnectedDetailsProps) {
  const webhookUrl = buildWebhookUrl(agent._id, integrationLink.integration.identifier);

  return (
    <AgentConnectedDetailsShell
      agent={agent}
      integrationLink={integrationLink}
      providerId={ChatProviderIdEnum.Slack}
      providerDisplayName="Slack"
      canRemoveIntegration={canRemoveIntegration}
      onRequestRemoveIntegration={onRequestRemoveIntegration}
      isRemovingIntegration={isRemovingIntegration}
      justConnected={justConnected}
    >
      {({ credentials, integrationName, isLoading }) => {
        const applicationId = (credentials?.applicationId as string | undefined) ?? '';
        const slackAppName = integrationName ?? integrationLink.integration.name;
        const manageSlackAppUrl = applicationId
          ? `${MANAGE_SLACK_APP_BASE_URL}/${applicationId}`
          : MANAGE_SLACK_APP_BASE_URL;

        return (
          <SlackDetailSections
            reinstallAction={<ReinstallSlackAppButton agent={agent} integrationLink={integrationLink} />}
            credentials={credentials}
            isLoading={isLoading}
            applicationId={applicationId}
            slackAppName={slackAppName}
            manageSlackAppUrl={manageSlackAppUrl}
            webhookUrl={webhookUrl}
          />
        );
      }}
    </AgentConnectedDetailsShell>
  );
}

/**
 * Re-runs Slack OAuth for the dashboard user's agent connection, so the OAuth callback updates that
 * connection in place instead of creating another one. Needed whenever the agent asks for scopes the
 * workspace hasn't granted yet, e.g. after enabling a forwarded platform event such as `link_shared`.
 * Slack keeps the bot token across reinstalls and adds the new scopes to it, so the grant applies to
 * every connection holding that workspace's token.
 */
/**
 * The connection the reinstall should update: the one the setup guide's install step created for this
 * user and agent, else this user's most recent connection for the integration, else the install
 * step's identifier (the callback then creates it, as a first install would). This flow sends no
 * context, and the callback only reconnects a connection whose context matches the caller's, so
 * connections bound to a context are left out.
 */
async function resolveReinstallConnectionIdentifier({
  environment,
  integrationIdentifier,
  subscriberId,
  fallbackIdentifier,
}: {
  environment: IEnvironment;
  integrationIdentifier: string;
  subscriberId: string;
  fallbackIdentifier: string;
}): Promise<string> {
  const { data: connections } = await listChannelConnections({ environment, integrationIdentifier, subscriberId });
  const ownConnections = connections.filter(
    (connection) => connection.subscriberId === subscriberId && connection.contextKeys.length === 0
  );

  if (ownConnections.some((connection) => connection.identifier === fallbackIdentifier)) {
    return fallbackIdentifier;
  }

  const [latest] = [...ownConnections].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return latest?.identifier ?? fallbackIdentifier;
}

function ReinstallSlackAppButton({
  agent,
  integrationLink,
}: {
  agent: AgentResponse;
  integrationLink: AgentIntegrationLink;
}) {
  const { currentUser } = useAuth();
  const { currentEnvironment } = useEnvironment();
  const { subscriberId, isReady } = useConnectSubscriber();
  const [isGenerating, setIsGenerating] = useState(false);

  const canReinstall = isReady && !!currentUser?._id && !!currentEnvironment;

  const handleReinstall = async () => {
    if (!canReinstall || !currentUser?._id || !currentEnvironment) return;

    setIsGenerating(true);
    // Open the tab while the click still counts as a user gesture: the requests below can outlast it,
    // and a window.open after them may be blocked as a popup. The tab is pointed at Slack once the URL
    // is ready, and closed if anything fails.
    const consentTab = window.open('', '_blank');

    if (consentTab) {
      consentTab.opener = null;
    }

    try {
      const integrationIdentifier = integrationLink.integration.identifier;
      const connectionIdentifier = await resolveReinstallConnectionIdentifier({
        environment: currentEnvironment,
        integrationIdentifier,
        subscriberId,
        fallbackIdentifier: buildAgentConnectionIdentifier(currentUser._id, agent._id),
      });
      const url = await generateConnectOAuthUrl({
        environment: currentEnvironment,
        integrationIdentifier,
        subscriberId,
        connectionIdentifier,
        autoLinkUser: true,
      });

      if (consentTab && !consentTab.closed) {
        consentTab.location.href = url;
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (error) {
      consentTab?.close();
      console.error(error);
      showErrorToast('Failed to start the Slack reinstall. Please try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <SectionLinkButton
            icon={RiLoopLeftLine}
            iconPosition="leading"
            onClick={handleReinstall}
            disabled={!canReinstall || isGenerating}
          >
            Reinstall app
          </SectionLinkButton>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        Re-run Slack consent to grant scopes your agent now needs, for example after enabling a platform event. Your
        existing connection is kept.
      </TooltipContent>
    </Tooltip>
  );
}

function SlackDetailSections({
  reinstallAction,
  credentials,
  isLoading,
  applicationId,
  slackAppName,
  manageSlackAppUrl,
  webhookUrl,
}: {
  reinstallAction: ReactNode;
  credentials?: ICredentials;
  isLoading: boolean;
  applicationId: string;
  slackAppName: string;
  manageSlackAppUrl: string;
  webhookUrl: string;
}) {
  const credentialFields = useMemo(
    () => [
      { key: 'applicationId' as keyof ICredentials, label: 'App ID', value: applicationId, secret: false },
      {
        key: 'clientId' as keyof ICredentials,
        label: 'Client ID',
        value: (credentials?.clientId as string | undefined) ?? '',
        secret: false,
      },
      {
        key: 'secretKey' as keyof ICredentials,
        label: 'Client Secret',
        value: (credentials?.secretKey as string | undefined) ?? '',
        secret: true,
      },
      {
        key: 'signingSecret' as keyof ICredentials,
        label: 'Signing Secret',
        value: (credentials?.signingSecret as string | undefined) ?? '',
        secret: true,
      },
    ],
    [applicationId, credentials?.clientId, credentials?.secretKey, credentials?.signingSecret]
  );

  return (
    <>
      <DetailSection
        title="Slack app metadata"
        action={
          <div className="flex items-center gap-3">
            {reinstallAction}
            <SectionLinkButton icon={RiArrowRightUpLine} href={manageSlackAppUrl}>
              Manage Slack App
            </SectionLinkButton>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ReadOnlyField
            label="Slack app name"
            value={slackAppName}
            mono={false}
            info="The display name of your connected Slack app."
          />
          {isLoading ? (
            <FieldSkeleton />
          ) : (
            <ReadOnlyField label="Slack app ID" value={applicationId} info="The unique identifier of your Slack app." />
          )}
        </div>
        <ReadOnlyField
          label="Webhook URL"
          value={webhookUrl}
          copyable
          info="Point your Slack app's Event Subscriptions and Interactivity request URLs at this endpoint. It receives Slack events for this agent."
        />
      </DetailSection>

      <DetailSection title="Slack credentials">
        {isLoading ? (
          <>
            <FieldSkeleton />
            <FieldSkeleton />
            <FieldSkeleton />
            <FieldSkeleton />
          </>
        ) : (
          credentialFields.map((field) => (
            <ReadOnlyField key={field.key} label={field.label} value={field.value} required secret={field.secret} />
          ))
        )}
      </DetailSection>
    </>
  );
}
