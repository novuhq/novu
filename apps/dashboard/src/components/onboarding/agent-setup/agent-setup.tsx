import { EnvironmentTypeEnum } from '@novu/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { type AgentSetupWorkflowPreview, useAgentSetupProgress } from '@/hooks/use-agent-setup-progress';
import { type SetupPromptUse, useSaveAgentSetupPath } from '@/hooks/use-save-agent-setup-path';
import { useTelemetry } from '@/hooks/use-telemetry';
import { loadFromStorage, saveToStorage } from '@/utils/local-storage';
import { buildRoute, ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import {
  type AgentProgressRow,
  buildAgentProgressRows,
  findAgentStalledAt,
  isAgentConnected,
  isAgentInstallComplete,
} from './agent-progress';
import { AgentProgressCard } from './agent-progress-card';
import { AgentPromptCard } from './agent-prompt-card';
import { AgentSetupFigure, type AgentSetupFigureInbox, type AgentSetupFigureWorkflow } from './agent-setup-figure';
import { loadChosenCodingAgent } from './coding-agents';
import { formatAppHost } from './first-notification';
import { type LiveInbox, liveInboxOf } from './live-inbox';
import {
  FirstNotificationSteps,
  MethodSwitch,
  SetupPage,
  type SetupStatus,
  SkipSetup,
  Step,
  setupSubtitle,
  useIsInboxConnected,
} from './setup-parts';
import { type FirstNotificationState, useFirstNotification } from './use-first-notification';

type AgentSetupProps = {
  /** Opens the setup by hand. */
  onManualSetup: () => void;
};

/** What the screen shows once the agent has signed in: its steps and the workflows it created. */
export type AgentSetupLiveProgress = {
  /** `Grok Build`, or undefined when the user copied the prompt and Novu does not know the agent. */
  agentLabel?: string;
  rows: AgentProgressRow[];
  workflows: AgentSetupWorkflowPreview[];
  isInstallComplete: boolean;
  /** The agent has not reported for 2 minutes. A new report makes it false again. */
  isStalled: boolean;
};

type AgentSetupViewProps = AgentSetupProps & {
  isInboxConnected: boolean;
  /** Called when the user copies the setup prompt or opens it in a coding agent. */
  onPromptUse?: (use: SetupPromptUse) => void;
  /** Absent until the agent connects: the screen then shows the prompt. */
  liveProgress?: AgentSetupLiveProgress;
  /** Present once the Inbox is connected and the agent has a workflow to send: the screen then shows the third step. */
  firstNotification?: FirstNotificationState;
  /** `localhost:3000`: where the user's app loaded the Inbox, when Novu knows it. */
  appHost?: string;
  /** How to open the Inbox of the user's app in the preview. Without it the preview is the drawn Inbox. */
  liveInbox?: LiveInbox;
  onSkip: () => void;
  onGoToDashboard: () => void;
  onNextStep?: () => void;
};

function setupStatus(
  isInboxConnected: boolean,
  liveProgress?: AgentSetupLiveProgress,
  firstNotification?: FirstNotificationState
): SetupStatus {
  if (firstNotification?.delivered) return { tone: 'connected', text: 'First notification delivered' };
  if (firstNotification) return { tone: 'connected', text: 'Inbox connected' };
  if (isInboxConnected) return { tone: 'done', text: 'Your Inbox is connected' };
  if (!liveProgress) return { tone: 'waiting', text: 'Waiting for your Inbox to load' };
  if (liveProgress.isInstallComplete) return { tone: 'waiting', text: 'Waiting for your app to load the Inbox' };

  if (liveProgress.isStalled) {
    return { tone: 'waiting', text: `No update from ${liveProgress.agentLabel ?? 'your agent'} in 2 minutes` };
  }

  return { tone: 'connected', text: `${liveProgress.agentLabel ?? 'Your agent'} connected` };
}

function figureWorkflow(
  liveProgress?: AgentSetupLiveProgress,
  firstNotification?: FirstNotificationState
): AgentSetupFigureWorkflow | undefined {
  if (!liveProgress) return undefined;

  // The progress lists the workflows newest first. The preview shows the first one the agent created, and from the
  // third step on the one that is sent or was delivered.
  const oldestFirst = [...liveProgress.workflows].reverse();
  const shownId = firstNotification?.delivered?.workflowId ?? firstNotification?.workflow?.workflowId;
  const shownIndex = oldestFirst.findIndex((workflow) => workflow.workflowId === shownId);
  const index = shownIndex === -1 ? 0 : shownIndex;
  const shown = oldestFirst[index];

  if (!shown) return undefined;

  const from = liveProgress.agentLabel ? ` FROM ${liveProgress.agentLabel.toUpperCase()}` : '';

  return { ...shown, caption: `${index + 1} OF ${oldestFirst.length}${from}` };
}

function figureInbox(
  liveProgress?: AgentSetupLiveProgress,
  firstNotification?: FirstNotificationState,
  live?: LiveInbox
): AgentSetupFigureInbox {
  if (!firstNotification) return { status: 'not-connected' };

  const { delivered } = firstNotification;

  if (!delivered) return { status: 'connected', live };

  // An In-App message can have no subject. The name of the workflow that sent it is then its title. The agent can
  // send a workflow other than the one this screen sends.
  const sentBy = liveProgress?.workflows.find((workflow) => workflow.workflowId === delivered.workflowId);
  const title =
    delivered.subject ?? sentBy?.name ?? delivered.workflowId ?? firstNotification.workflow?.name ?? 'Notification';

  return { status: 'delivered', notification: { title, body: delivered.body }, live };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** The agent setup screen without its data: the container below gives it the progress and the actions. */
export function AgentSetupView({
  isInboxConnected,
  liveProgress,
  firstNotification,
  appHost,
  liveInbox,
  onManualSetup,
  onPromptUse,
  onSkip,
  onGoToDashboard,
  onNextStep,
}: AgentSetupViewProps) {
  const agent = liveProgress?.agentLabel;

  return (
    <SetupPage
      status={setupStatus(isInboxConnected, liveProgress, firstNotification)}
      subtitle={setupSubtitle(firstNotification)}
      figure={
        <AgentSetupFigure
          workflow={figureWorkflow(liveProgress, firstNotification)}
          inbox={figureInbox(liveProgress, firstNotification, liveInbox)}
        />
      }
    >
      {firstNotification ? (
        <div className="mt-7">
          <FirstNotificationSteps
            doneSteps={[
              {
                title: 'Prompt your agent to install Novu',
                description: `${agent ?? 'Your agent'} created ${plural(liveProgress?.workflows.length ?? 0, 'workflow')} and added <Inbox /> to your app.`,
              },
              {
                title: 'Run your app and open the Inbox',
                description: appHost ? `Loaded on ${appHost}.` : 'Loaded in your app.',
              },
            ]}
            sendDescription={`Send it from here, run the command, or ask ${agent ?? 'your agent'} to send it.`}
            firstNotification={firstNotification}
            onGoToDashboard={onGoToDashboard}
            onNextStep={onNextStep}
          />
        </div>
      ) : (
        <AgentInstallSteps
          liveProgress={liveProgress}
          onManualSetup={onManualSetup}
          onPromptUse={onPromptUse}
          onSkip={onSkip}
        />
      )}
    </SetupPage>
  );
}

// The steps before the Inbox connects: the prompt, then the agent's live progress.
function AgentInstallSteps({
  liveProgress,
  onManualSetup,
  onPromptUse,
  onSkip,
}: Pick<AgentSetupViewProps, 'liveProgress' | 'onManualSetup' | 'onPromptUse' | 'onSkip'>) {
  const agent = liveProgress?.agentLabel;
  const isStalled = liveProgress?.isStalled ?? false;
  const liveDescription = `Stay in ${agent ?? 'your agent'}. Each step shows up here as it happens.`;
  const stalledDescription = `It may be waiting for your OK in ${agent ?? 'your agent'}. Check there, or copy the prompt again.`;

  return (
    <>
      <div className="mt-9 flex flex-col gap-6">
        <MethodSwitch method="agent" onChange={onManualSetup} />
        <ol className="flex w-full flex-col">
          {liveProgress ? (
            <Step
              number={1}
              title={
                isStalled
                  ? `${agent ?? 'Your agent'} has gone quiet`
                  : `${agent ?? 'Your agent'} ${liveProgress.isInstallComplete ? 'installed' : 'is installing'} Novu`
              }
              description={isStalled ? stalledDescription : liveDescription}
              reservedDescription={isStalled ? liveDescription : stalledDescription}
              isActive
            >
              <AgentProgressCard
                rows={liveProgress.rows}
                workflows={liveProgress.workflows}
                isStalled={isStalled}
                onPromptUse={onPromptUse}
              />
            </Step>
          ) : (
            <Step number={1} title="Prompt your agent to install Novu" isActive>
              <p className="-mt-2 text-[13px] font-medium leading-[1.6] text-[#99a0ae]">
                Paste it into any coding agent. It asks before it changes a file.
              </p>
              <AgentPromptCard onPromptUse={onPromptUse} />
            </Step>
          )}
          <Step
            number={2}
            title="Run your app and open the Inbox"
            description={
              liveProgress ? 'Start your dev server and open your app. Your first notification lands there.' : undefined
            }
            isActive={Boolean(liveProgress) && !isStalled}
            isLast={!liveProgress}
          />
          {liveProgress ? <Step number={3} title="Send your first notification" isActive={false} isLast /> : null}
        </ol>
      </div>

      <SkipSetup onSkip={onSkip} />
    </>
  );
}

const STARTED_AT_STORAGE_KEY = 'novu-agent-setup-started-at';

// When the user first opened the setup screen for this environment: the zero of the steps' times. It is kept so a
// reload shows the same times.
function useSetupStartedAt(environmentId: string | undefined): string | undefined {
  return useMemo(() => {
    if (!environmentId) return undefined;

    const stored = loadFromStorage<string>(`${STARTED_AT_STORAGE_KEY}-${environmentId}`, 'startedAt');

    if (stored) return stored;

    const now = new Date().toISOString();
    saveToStorage(`${STARTED_AT_STORAGE_KEY}-${environmentId}`, now, 'startedAt');

    return now;
  }, [environmentId]);
}

// True from the given time on. A new report from the agent moves the time ahead, and this is false again.
function useHasPassed(isoTime: string | undefined): boolean {
  const time = isoTime ? Date.parse(isoTime) : undefined;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (time === undefined) return;

    // A timer can fire a moment early, so the clock is never set before the time it waited for.
    const timer = setTimeout(() => setNow(Math.max(Date.now(), time)), Math.max(time - Date.now(), 0));

    return () => clearTimeout(timer);
  }, [time]);

  return time !== undefined && now >= time;
}

function useLiveProgress({
  progress,
  workflows,
  environment,
}: ReturnType<typeof useAgentSetupProgress>): AgentSetupLiveProgress | undefined {
  const { currentOrganization } = useAuth();
  const startedAt = useSetupStartedAt(environment?._id);
  const stalledAt = findAgentStalledAt(progress);
  const isStalled = useHasPassed(stalledAt);

  if (!progress || !isAgentConnected(progress)) return undefined;

  const workspace = [currentOrganization?.name, environment?.name].filter(Boolean).join(' · ');

  const agentLabel = loadChosenCodingAgent()?.label;

  return {
    agentLabel,
    rows: buildAgentProgressRows(progress, {
      agentLabel,
      workspace: workspace || undefined,
      startedAt,
      stalledAt: isStalled ? stalledAt : undefined,
    }),
    workflows,
    isInstallComplete: isAgentInstallComplete(progress),
    isStalled,
  };
}

/** The first screen of the Product notifications path: the prompt for the user's coding agent. */
export function AgentSetup({ onManualSetup }: AgentSetupProps) {
  const navigate = useNavigate();
  const telemetry = useTelemetry();
  const saveSetupPath = useSaveAgentSetupPath();
  const isInboxConnected = useIsInboxConnected();
  const setup = useAgentSetupProgress();
  const liveProgress = useLiveProgress(setup);
  const { currentEnvironment, environments, switchEnvironment } = useEnvironment();
  const developmentEnvironment = environments?.find((environment) => environment.type === EnvironmentTypeEnum.DEV);
  const wasWaiting = useRef(false);
  const isProgressLoaded = Boolean(setup.progress);

  // The third step needs a workflow of the agent that has an In-App step. Without one, the screen works as before.
  const firstNotification = useFirstNotification({
    environment: setup.environment,
    progress: setup.progress,
    workflows: setup.workflows,
    areWorkflowStepsLoaded: setup.areWorkflowStepsLoaded,
    enabled: isInboxConnected === true && Boolean(liveProgress),
    onSent: () => telemetry(TelemetryEvent.INBOX_NOTIFICATION_SENT, { source: 'agent-setup' }),
  });

  const isReadyToDecide = isProgressLoaded && setup.areWorkflowStepsLoaded;
  const hasThirdStep = Boolean(firstNotification);

  // Without a workflow that can reach the Inbox there is nothing to send here, so the screen moves on to the manual
  // embed step, which sends its own notification. It moves on only when the Inbox connects while this screen is open, so an organization whose Inbox was
  // connected before can still read the screen.
  useEffect(() => {
    if (isInboxConnected === false) {
      wasWaiting.current = true;

      return;
    }

    if (isInboxConnected && wasWaiting.current && isReadyToDecide && !hasThirdStep) {
      // The next screens work on the selected environment, so select the one that just connected.
      if (developmentEnvironment && currentEnvironment?._id !== developmentEnvironment._id) {
        switchEnvironment(developmentEnvironment.slug);
      }

      void navigate(ROUTES.INBOX_EMBED);
    }
  }, [
    isInboxConnected,
    isReadyToDecide,
    hasThirdStep,
    navigate,
    developmentEnvironment,
    currentEnvironment?._id,
    switchEnvironment,
  ]);

  const handleSkip = () => {
    telemetry(TelemetryEvent.SKIP_ONBOARDING_CLICKED, { usecase: 'inbox', skippedFrom: 'agent-setup' });
    void navigate(ROUTES.WELCOME);
  };

  const handleGoToDashboard = () => {
    telemetry(TelemetryEvent.ONBOARDING_COMPLETED, { usecase: 'inbox', completedFrom: 'agent-setup' });
    // The setup ran on Development, so the dashboard opens there.
    void navigate(
      developmentEnvironment
        ? buildRoute(ROUTES.WELCOME, { environmentSlug: developmentEnvironment.slug ?? '' })
        : ROUTES.WELCOME
    );
  };

  return (
    <AgentSetupView
      isInboxConnected={isInboxConnected === true}
      liveProgress={liveProgress}
      firstNotification={firstNotification}
      appHost={formatAppHost(setup.progress?.inbox?.origin)}
      liveInbox={liveInboxOf(setup.environment, setup.progress)}
      onManualSetup={onManualSetup}
      onPromptUse={({ path, codingAgent }) => saveSetupPath(path, codingAgent)}
      onSkip={handleSkip}
      onGoToDashboard={handleGoToDashboard}
      onNextStep={() => telemetry(TelemetryEvent.INBOX_NEXT_STEP_CLICKED, { nextStep: 'mcp', from: 'agent-setup' })}
    />
  );
}
