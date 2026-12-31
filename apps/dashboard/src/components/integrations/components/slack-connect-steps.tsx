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
import { useConnectButtonAuth } from '@/hooks/use-inbox-auth';
import {
  APPLICATION_IDENTIFIER_PLACEHOLDER,
  buildConnectButtonPrompt,
  buildConnectButtonSnippet,
  CONNECT_BUTTONS,
  type ConnectButtonGuideOptions,
  NOVU_REACT_PACKAGE,
} from '@/utils/connect-button-setup';

const ADD_TO_SLACK_LABEL = 'Add to Slack ↗';
const INTEGRATION_IDENTIFIER_PLACEHOLDER = '<YOUR_INTEGRATION_IDENTIFIER>';

type SlackInstallTestButtonProps = {
  integrationIdentifier?: string;
  /** The dashboard's Novu session runs in the current environment, so it can only connect an integration there. */
  isInCurrentEnvironment: boolean;
  onInstalled?: () => void;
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
          <p className="text-fg-muted text-label-xsmall-plus">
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
  onInstalled?: () => void;
}) {
  const { subscriberId, isReady } = useConnectSubscriber();
  // The SDK's default identifier is per subscriber only, so each Slack integration gets its own test connection.
  const connectionIdentifier = `chconn-slack-${integrationIdentifier}-${subscriberId}`;

  if (!isReady) return <SetupButton disabled>{ADD_TO_SLACK_LABEL}</SetupButton>;

  return (
    <SlackConnectButton
      integrationIdentifier={integrationIdentifier}
      subscriberId={subscriberId}
      connectionIdentifier={connectionIdentifier}
      connectionMode="subscriber"
      connectLabel={ADD_TO_SLACK_LABEL}
      connectedLabel="Added to your Slack"
      onConnectSuccess={() => {
        showSuccessToast('The Slack app is in your workspace. Now send yourself a test message.');
        onInstalled?.();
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
      <p className="text-paragraph-xsmall text-fg-muted">
        Skipped.{' '}
        <button
          type="button"
          className="text-fg-subtle hover:text-fg-base underline"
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
        />
        <SetupButton onClick={() => sendTestMessage()} disabled={!integrationId || isSending}>
          {isSending ? 'Sending…' : isSent ? 'Send again' : 'Send test message'}
        </SetupButton>
      </div>
      {!isSent && (
        <button
          type="button"
          className="text-label-xsmall-plus text-fg-muted hover:text-fg-subtle self-start"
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

function useSnippetOptions({
  integrationIdentifier,
  applicationIdentifier,
}: SlackConnectButtonCodeProps): ConnectButtonGuideOptions {
  const auth = useConnectButtonAuth(applicationIdentifier);

  return {
    integrationIdentifier: integrationIdentifier?.trim() || INTEGRATION_IDENTIFIER_PLACEHOLDER,
    applicationIdentifier: applicationIdentifier || APPLICATION_IDENTIFIER_PLACEHOLDER,
    auth,
    surface: { kind: 'integrationStore' },
  };
}

/** Hands the Connect button work to the developer's coding agent: open the prompt in Cursor or copy it. */
export function SlackConnectPromptActions(props: SlackConnectButtonCodeProps) {
  const options = useSnippetOptions(props);

  return (
    <CursorPromptActions
      prompt={buildConnectButtonPrompt(CONNECT_BUTTONS.slack, options)}
      source="integration-store-slack-connect"
      compact
    />
  );
}

/** How to put the Slack Connect button in the developer's own app. */
export function SlackConnectButtonCode(props: SlackConnectButtonCodeProps) {
  const options = useSnippetOptions(props);

  return (
    <div className="flex flex-col gap-3 pt-3">
      <CodeBlock code={`npm install ${NOVU_REACT_PACKAGE}`} language="shell" title="Terminal" />
      <CodeBlock
        code={buildConnectButtonSnippet(CONNECT_BUTTONS.slack, options)}
        language="tsx"
        title="slack-connect.tsx"
      />
    </div>
  );
}
