import { SlackConnectButton } from '@novu/react';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { sendSlackTestMessage } from '@/api/integrations';
import { SetupButton } from '@/components/agents/setup-guide-primitives';
import { ConnectSubscriberProvider, useConnectSubscriber } from '@/components/connect/connect-subscriber-provider';
import { CursorPromptActions } from '@/components/onboarding/connect-agent/prebuilt-prompt-banner';
import { CodeBlock } from '@/components/primitives/code-block';
import { InlineToast } from '@/components/primitives/inline-toast';
import { showErrorToast, showSuccessToast } from '@/components/primitives/sonner-helpers';
import { useEnvironment } from '@/context/environment/hooks';

const SLACK_REACT_PACKAGE = '@novu/react';
const ADD_TO_SLACK_LABEL = 'Add to Slack ↗';
const APPLICATION_IDENTIFIER_PLACEHOLDER = '<YOUR_NOVU_APPLICATION_IDENTIFIER>';
const INTEGRATION_IDENTIFIER_PLACEHOLDER = '<YOUR_INTEGRATION_IDENTIFIER>';

function escapeJsxAttribute(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildSlackConnectSnippet(integrationIdentifier: string, applicationIdentifier: string): string {
  return `import { NovuProvider, SlackConnectButton } from '${SLACK_REACT_PACKAGE}';

// Render it for the signed-in user: each user connects their own Slack workspace.
<NovuProvider
  applicationIdentifier="${escapeJsxAttribute(applicationIdentifier)}"
  subscriberId="YOUR_SUBSCRIBER_ID"
>
  <SlackConnectButton integrationIdentifier="${escapeJsxAttribute(integrationIdentifier)}" />
</NovuProvider>;`;
}

function buildSlackConnectPrompt(integrationIdentifier: string, applicationIdentifier: string): string {
  return `Add the Novu SlackConnectButton from @novu/react to my app so each of my users can connect their own Slack workspace and get notifications there.

Context: the Slack integration already exists in Novu. This is a frontend change only: do NOT run the Novu CLI or keyless mode.

Requirements:
- Install @novu/react with my project's package manager.
- Render <SlackConnectButton /> inside a <NovuProvider> configured for the signed-in user.
- Use applicationIdentifier="${applicationIdentifier}" and integrationIdentifier="${integrationIdentifier}". Read applicationIdentifier from an environment variable rather than hardcoding it.
- Pass the signed-in user's id as subscriberId, from my app's existing auth; don't hardcode it.
- Follow my app's framework, routing, styling and TypeScript conventions, and put the button somewhere sensible, such as notification settings.

Reference: https://docs.novu.co/platform/integrations/chat/slack`;
}

type SlackInstallTestButtonProps = {
  integrationIdentifier?: string;
  /** The dashboard's Novu session runs in the current environment, so it can only connect an integration there. */
  isInCurrentEnvironment: boolean;
  onInstalled: () => void;
};

/**
 * Installs the Slack app in the user's own workspace, with the same button their users will click. The connection
 * is made for the signed-in dashboard user, as a subscriber of the integration's environment.
 */
export function SlackInstallTestButton({
  integrationIdentifier,
  isInCurrentEnvironment,
  onInstalled,
}: SlackInstallTestButtonProps) {
  if (!integrationIdentifier || !isInCurrentEnvironment) {
    return (
      <div className="flex flex-col gap-1.5">
        <SetupButton disabled>{ADD_TO_SLACK_LABEL}</SetupButton>
        {integrationIdentifier && !isInCurrentEnvironment && (
          <p className="text-text-soft text-label-xs">
            Switch the dashboard to the integration’s environment to test it.
          </p>
        )}
      </div>
    );
  }

  return (
    <ConnectSubscriberProvider>
      <SlackInstallTestConnect integrationIdentifier={integrationIdentifier} onInstalled={onInstalled} />
    </ConnectSubscriberProvider>
  );
}

function SlackInstallTestConnect({
  integrationIdentifier,
  onInstalled,
}: {
  integrationIdentifier: string;
  onInstalled: () => void;
}) {
  const { subscriberId, isReady } = useConnectSubscriber();

  if (!isReady) return <SetupButton disabled>{ADD_TO_SLACK_LABEL}</SetupButton>;

  return (
    <SlackConnectButton
      integrationIdentifier={integrationIdentifier}
      subscriberId={subscriberId}
      connectionMode="subscriber"
      connectLabel={ADD_TO_SLACK_LABEL}
      connectedLabel="Added to your Slack"
      onConnectSuccess={() => {
        showSuccessToast('The Slack app is in your workspace. Now send yourself a test message.');
        onInstalled();
      }}
      onConnectError={() => showErrorToast("Couldn't add the app to Slack. Try again.")}
      appearance={{ elements: { channelConnectButton: 'nt-h-8 nt-px-3 nt-rounded-lg' } }}
    />
  );
}

type SlackTestStepContentProps = {
  /** The integration "Create app" made, with its identifier and environment. Unset until then. */
  integrationId?: string;
  integrationIdentifier?: string;
  environmentId?: string;
  isInCurrentEnvironment: boolean;
  isSkipped: boolean;
  onSkippedChange: (isSkipped: boolean) => void;
  onSent: () => void;
};

/**
 * The test step: add the app to a workspace, then DM yourself a test message from it. It can be skipped, since the
 * message comes from the app and anyone else in that workspace could see the app there.
 */
export function SlackTestStepContent({
  integrationId,
  integrationIdentifier,
  environmentId,
  isInCurrentEnvironment,
  isSkipped,
  onSkippedChange,
  onSent,
}: SlackTestStepContentProps) {
  const { environments } = useEnvironment();
  const [isInstalled, setIsInstalled] = useState(false);
  const [isSent, setIsSent] = useState(false);
  const environment = environments?.find((env) => env._id === environmentId);

  const { mutate: sendTestMessage, isPending: isSending } = useMutation({
    mutationFn: () => {
      if (!integrationId || !environment) throw new Error('Create the Slack app first.');

      return sendSlackTestMessage(integrationId, environment);
    },
    onSuccess: () => {
      setIsSent(true);
      onSent();
      showSuccessToast('Test message sent. Check your Slack DMs from the app.');
    },
    onError: (error: unknown) =>
      showErrorToast(error instanceof Error ? error.message : "Couldn't send the test message. Try again."),
  });

  if (isSkipped) {
    return (
      <p className="text-paragraph-xs text-text-soft">
        Skipped.{' '}
        <button
          type="button"
          className="text-text-sub hover:text-text-strong underline"
          onClick={() => onSkippedChange(false)}
        >
          Test it now
        </button>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <InlineToast
        variant="warning"
        title="Use a test workspace."
        description="Pick one without real users, like a personal or sandbox workspace. The app will show up there, and its test message could look like a real notification."
      />
      <div className="flex flex-wrap items-center gap-2">
        <SlackInstallTestButton
          integrationIdentifier={integrationIdentifier}
          isInCurrentEnvironment={isInCurrentEnvironment}
          onInstalled={() => setIsInstalled(true)}
        />
        <SetupButton onClick={() => sendTestMessage()} disabled={!isInstalled || isSending}>
          {isSending ? 'Sending…' : isSent ? 'Send again' : 'Send test message'}
        </SetupButton>
      </div>
      {!isSent && (
        <button
          type="button"
          className="text-label-xs text-text-soft hover:text-text-sub self-start"
          onClick={() => onSkippedChange(true)}
        >
          Skip this step
        </button>
      )}
    </div>
  );
}

type SlackConnectButtonCodeProps = {
  integrationIdentifier?: string;
  applicationIdentifier?: string;
};

function resolveIdentifiers({ integrationIdentifier, applicationIdentifier }: SlackConnectButtonCodeProps) {
  return {
    integration: integrationIdentifier?.trim() || INTEGRATION_IDENTIFIER_PLACEHOLDER,
    application: applicationIdentifier || APPLICATION_IDENTIFIER_PLACEHOLDER,
  };
}

/** Hands the Connect button work to the developer's coding agent: open the prompt in Cursor or copy it. */
export function SlackConnectPromptActions(props: SlackConnectButtonCodeProps) {
  const { integration, application } = resolveIdentifiers(props);

  return (
    <CursorPromptActions
      prompt={buildSlackConnectPrompt(integration, application)}
      source="integration-store-slack-connect"
      compact
    />
  );
}

/** How to put the Slack Connect button in the developer's own app. */
export function SlackConnectButtonCode(props: SlackConnectButtonCodeProps) {
  const { integration, application } = resolveIdentifiers(props);

  return (
    <div className="flex flex-col gap-3 pt-3">
      <CodeBlock code={`npm install ${SLACK_REACT_PACKAGE}`} language="shell" title="Terminal" />
      <CodeBlock code={buildSlackConnectSnippet(integration, application)} language="tsx" title="slack-connect.tsx" />
    </div>
  );
}
