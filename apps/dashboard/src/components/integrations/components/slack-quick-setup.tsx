import { useId, useState } from 'react';
import { SetupButton, SetupStep, SetupStepperRail } from '@/components/agents/setup-guide-primitives';
import { Input } from '@/components/primitives/input';
import { SecretInput } from '@/components/primitives/secret-input';
import { useAuth } from '@/context/auth/hooks';
import { SlackConnectButtonCode, SlackConnectPromptActions, SlackTestStepContent } from './slack-connect-steps';
import { SLACK_APP_NAME_MAX_LENGTH, SLACK_APPS_URL } from './utils/slack-app';

type SlackQuickSetupProps = {
  /** The Slack app Novu created, once "Create app" has run. */
  appId?: string;
  isCreating: boolean;
  /** False while the form can't create the integration yet, e.g. its name is empty. */
  canCreate: boolean;
  onCreateApp: (configToken: string, appName: string) => void;
  /** The integration "Create app" made: the test install connects to it and the test message comes from it. */
  createdIntegrationId?: string;
  createdIntegrationIdentifier?: string;
  createdEnvironmentId?: string;
  /** False when the integration lives in another environment than the dashboard's. */
  isInCurrentEnvironment: boolean;
  /** The identifier the integration is saved with, for the Connect button snippet. */
  integrationIdentifier?: string;
  /** The Novu application identifier of the integration's environment, for the Connect button snippet. */
  applicationIdentifier?: string;
};

/**
 * Quick setup for Slack: paste an App Configuration Token and Novu creates the Slack app and saves its
 * credentials. The user then turns on public distribution, adds the app to a test workspace and sends
 * themselves a test message (or skips that), and puts the Slack Connect button in their app.
 */
export function SlackQuickSetup({
  appId,
  isCreating,
  canCreate,
  onCreateApp,
  createdIntegrationId,
  createdIntegrationIdentifier,
  createdEnvironmentId,
  isInCurrentEnvironment,
  integrationIdentifier,
  applicationIdentifier,
}: SlackQuickSetupProps) {
  const fieldId = useId();
  const appNameFieldId = useId();
  const { currentOrganization } = useAuth();
  const [configToken, setConfigToken] = useState('');
  // The organization's name is a better start than the integration's "Slack", which Slack won't take.
  const [isTestSent, setIsTestSent] = useState(false);
  const [isTestSkipped, setIsTestSkipped] = useState(false);
  const [appName, setAppName] = useState(() => (currentOrganization?.name ?? '').slice(0, SLACK_APP_NAME_MAX_LENGTH));
  const isCreated = !!appId;
  const trimmedToken = configToken.trim();
  const trimmedAppName = appName.trim();
  const hasSlackInName = /slack/i.test(trimmedAppName);
  const isReady = !!trimmedToken && !!trimmedAppName && !hasSlackInName && canCreate && !isCreating;

  const createApp = () => {
    if (!isReady) return;
    onCreateApp(trimmedToken, trimmedAppName);
  };

  // The fields sit inside the integration form; Enter creates the app instead of submitting it.
  const createOnEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    createApp();
  };

  return (
    <SetupStepperRail className="-ml-3 pb-4">
      <SetupStep
        index={1}
        status={isCreated ? 'completed' : 'current'}
        title="Create Slack App automatically"
        description="Generate an App Configuration Token in Slack and paste it here. Novu uses it once to create the app and save its credentials."
        extraContent={
          isCreated ? null : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <label htmlFor={appNameFieldId} className="text-label-xsmall-plus text-fg-subtle">
                  App name <span className="text-primary-base">*</span>
                </label>
                <Input
                  id={appNameFieldId}
                  size="xs"
                  autoComplete="off"
                  placeholder="e.g. Acme Notifications"
                  maxLength={SLACK_APP_NAME_MAX_LENGTH}
                  hasError={hasSlackInName}
                  value={appName}
                  onChange={(event) => setAppName(event.target.value)}
                  onKeyDown={createOnEnter}
                />
                <p
                  className={
                    hasSlackInName ? 'text-label-xsmall-plus text-error-base' : 'text-paragraph-xsmall text-fg-muted'
                  }
                >
                  {hasSlackInName
                    ? 'Slack doesn’t allow the word “Slack” in app names.'
                    : 'What your subscribers see in Slack when it sends them a message.'}
                </p>
              </div>
              <SetupButton href={SLACK_APPS_URL}>Slack App Configuration Token</SetupButton>
              <div className="flex items-end gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <label htmlFor={fieldId} className="text-label-xsmall-plus text-fg-subtle">
                    App Configuration Token <span className="text-primary-base">*</span>
                  </label>
                  <SecretInput
                    id={fieldId}
                    size="xs"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="xoxe.xoxp-1-..."
                    className="font-code"
                    value={configToken}
                    onChange={setConfigToken}
                    onKeyDown={createOnEnter}
                  />
                </div>
                <SetupButton onClick={createApp} disabled={!isReady}>
                  {isCreating ? 'Creating…' : 'Create app'}
                </SetupButton>
              </div>
            </div>
          )
        }
      />
      <SetupStep
        index={2}
        status="current"
        dimmed={!isCreated}
        title="Enable Slack Public Distribution"
        description="Let workspaces outside yours install the app. Turn it on in Manage Distribution."
        extraContent={
          <SetupButton href={appId ? `${SLACK_APPS_URL}/${appId}/distribute` : SLACK_APPS_URL} disabled={!isCreated}>
            Enable Slack App
          </SetupButton>
        }
      />
      <SetupStep
        index={3}
        status={isTestSent || isTestSkipped ? 'completed' : 'current'}
        dimmed={!isCreated}
        title="Send a test message"
        description="Add the app to your Slack workspace with the same button your users will click, then send yourself a test DM."
        extraContent={
          isCreated ? (
            <SlackTestStepContent
              integrationId={createdIntegrationId}
              integrationIdentifier={createdIntegrationIdentifier}
              environmentId={createdEnvironmentId}
              isInCurrentEnvironment={isInCurrentEnvironment}
              isSkipped={isTestSkipped}
              onSkippedChange={setIsTestSkipped}
              onSent={() => setIsTestSent(true)}
            />
          ) : null
        }
      />
      <SetupStep
        index={4}
        status="current"
        dimmed={!isCreated}
        title="Add the Slack Connect button to your app"
        description="Your users connect their Slack workspace with it, then Novu can send them Slack notifications."
        extraContent={
          isCreated ? (
            <SlackConnectPromptActions
              integrationIdentifier={integrationIdentifier}
              applicationIdentifier={applicationIdentifier}
            />
          ) : null
        }
        fullWidthContent={
          isCreated ? (
            <SlackConnectButtonCode
              integrationIdentifier={integrationIdentifier}
              applicationIdentifier={applicationIdentifier}
            />
          ) : null
        }
      />
    </SetupStepperRail>
  );
}
