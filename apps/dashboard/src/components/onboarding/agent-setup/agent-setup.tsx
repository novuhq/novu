import { ChannelTypeEnum, EnvironmentTypeEnum } from '@novu/shared';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { RiArrowRightSLine, RiCheckboxCircleFill } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import { PanelEdge, StoryBackdrop } from '@/components/auth/auth-split-layout';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { type AgentSetupWorkflowPreview, useAgentSetupProgress } from '@/hooks/use-agent-setup-progress';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { useTelemetry } from '@/hooks/use-telemetry';
import { loadFromStorage, saveToStorage } from '@/utils/local-storage';
import { buildRoute, ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';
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
import { DeliveredFirstNotification, SendFirstNotification } from './first-notification-step';
import { type FirstNotificationState, useFirstNotification } from './use-first-notification';

const ASSETS = '/images/onboarding/agent-setup';
const INTER_FEATURES = "[font-feature-settings:'cv09'_1,'ss11'_1,'calt'_0,'liga'_0]";
const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181b]';

type AgentSetupProps = {
  /** Opens the setup by hand. */
  onManualSetup: () => void;
};

// The Inbox of the user's own app marks the Development In-App integration as connected when it first loads. The
// prompt tells the agent to work on Development, so that environment is watched, whichever one the user has selected.
function useIsInboxConnected(): boolean | undefined {
  const { currentEnvironment, environments } = useEnvironment();
  const { integrations } = useFetchIntegrations({ refetchInterval: 2000, refetchOnWindowFocus: false });
  const watchedEnvironment =
    environments?.find((environment) => environment.type === EnvironmentTypeEnum.DEV) ?? currentEnvironment;

  if (!integrations || !watchedEnvironment) return undefined;

  return Boolean(
    integrations.find(
      (integration) =>
        integration._environmentId === watchedEnvironment._id && integration.channel === ChannelTypeEnum.IN_APP
    )?.connected
  );
}

type SetupStatus = { tone: 'waiting' | 'done' | 'connected'; text: string };

function StatusLine({ status }: { status: SetupStatus }) {
  return (
    <div
      className={cn(
        'flex items-center gap-1 text-[13px] font-medium leading-5 tracking-[-0.006em]',
        status.tone === 'connected' ? 'text-[#1fc16b]' : 'text-[#52525b]'
      )}
    >
      {status.tone === 'waiting' ? (
        <img
          src={`${ASSETS}/loader-fill.svg`}
          alt=""
          className="size-3.5 shrink-0 animate-spin [animation-duration:3s] motion-reduce:animate-none"
        />
      ) : (
        <RiCheckboxCircleFill
          className={cn('size-3.5 shrink-0', status.tone === 'connected' ? 'text-[#1fc16b]' : 'text-[#347868]')}
        />
      )}
      <span aria-live="polite">{status.text}</span>
    </div>
  );
}

function MethodSwitch({ onManualSetup }: { onManualSetup: () => void }) {
  const item = 'rounded-md px-3 py-1.5 text-[13px] font-medium leading-[1.1] whitespace-nowrap';

  return (
    <div className="flex items-start gap-px self-start rounded-[7px] bg-[#f4f4f5] p-px">
      <button
        type="button"
        aria-pressed
        className={cn(
          item,
          'bg-white text-[#18181b] shadow-[0_0_0_1px_#00000014,0_1px_2px_-1px_#00000014,0_2px_4px_0_#0000000a]',
          FOCUS_RING
        )}
      >
        Agent setup
      </button>
      <button
        type="button"
        aria-pressed={false}
        onClick={onManualSetup}
        className={cn(item, 'text-[#71717a] transition-colors hover:text-[#18181b]', FOCUS_RING)}
      >
        Manual setup
      </button>
    </div>
  );
}

function StepDone() {
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#f4f5f6] shadow-[0_0_0_1px_white,0_0_0_2px_#e1e4ea]">
      <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full border border-[#5ec269] bg-[#77db89] shadow-[inset_0_-3px_0_0_#64ce6e]">
        <img src={`${ASSETS}/check-step.svg`} alt="" className="h-[6.6px] w-1.5" />
      </span>
    </span>
  );
}

function StepNumber({ children, isActive }: { children: ReactNode; isActive: boolean }) {
  return (
    <span
      className={cn(
        'flex shrink-0 flex-col items-center overflow-hidden rounded-full bg-[#f4f5f6] p-0.5 shadow-[0_0_0_1px_white,0_0_0_2px_#e1e4ea]',
        isActive ? 'text-[#0e121b]' : 'text-[#99a0ae]'
      )}
    >
      <span className="w-4 text-center text-xs font-medium leading-4">{children}</span>
    </span>
  );
}

function Step({
  number,
  title,
  description,
  reservedDescription,
  isActive,
  isDone = false,
  isLast = false,
  children,
}: {
  number: number;
  title: string;
  description?: string;
  /**
   * The description this step shows in its other state. It is laid out unseen under the description, so the step
   * is as tall as the longer of the two at every width and nothing below it moves when the state changes.
   */
  reservedDescription?: string;
  isActive: boolean;
  /** A finished step shows a check in place of its number. */
  isDone?: boolean;
  isLast?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex w-full items-start gap-[15px]">
      <div aria-hidden className="relative flex w-5 shrink-0 flex-col items-center self-stretch">
        {isLast ? (
          <img src={`${ASSETS}/rail-stub.png`} alt="" className="h-0.5 w-px max-w-none object-cover" />
        ) : (
          <span className="h-0.5 w-px" />
        )}
        {isDone ? <StepDone /> : <StepNumber isActive={isActive}>{number}</StepNumber>}
        <span className="relative min-h-px w-px flex-1">
          <img
            src={`${ASSETS}/${isLast ? 'rail-line-last.png' : 'rail-line.png'}`}
            alt=""
            className="absolute inset-0 size-full max-w-none object-cover"
          />
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 pb-6">
        <div className="flex flex-col gap-1">
          <h2
            className={cn(
              'text-sm font-medium leading-5 tracking-[-0.006em]',
              isDone ? 'text-[#2f3037]' : isActive ? 'text-[#18181b]' : 'text-[#52525b]'
            )}
          >
            {title}
          </h2>
          {description ? (
            <div className="grid text-[13px] leading-5 text-[#99a0ae]">
              <p className="col-start-1 row-start-1">{description}</p>
              {reservedDescription ? (
                <p aria-hidden className="invisible col-start-1 row-start-1">
                  {reservedDescription}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        {children}
      </div>
    </li>
  );
}

function SkipSetup({ onSkip }: { onSkip: () => void }) {
  return (
    <div className="flex items-center gap-3 self-start overflow-hidden rounded-lg border border-[#f2f5f8] bg-[#fbfbfb] py-1.5 pl-2 pr-1.5">
      <span aria-hidden className="h-[22px] w-1 rounded-full bg-[#717784]" />
      <div className="flex items-center gap-6">
        <span className="whitespace-nowrap text-xs font-medium leading-4 text-[#0e121b]">Not the right time?</span>
        <button
          type="button"
          onClick={onSkip}
          className={cn(
            'flex items-center rounded p-1 text-[#525866] transition-colors hover:text-[#0e121b]',
            FOCUS_RING
          )}
        >
          <span className="whitespace-nowrap px-1 text-xs font-medium leading-4">Skip setup</span>
          <RiArrowRightSLine className="size-4" />
        </button>
      </div>
    </div>
  );
}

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
  /** Absent until the agent connects: the screen then shows the prompt. */
  liveProgress?: AgentSetupLiveProgress;
  /** Present once the Inbox is connected and the agent has a workflow to send: the screen then shows the third step. */
  firstNotification?: FirstNotificationState;
  /** `localhost:3000`: where the user's app loaded the Inbox, when Novu knows it. */
  appHost?: string;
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
  firstNotification?: FirstNotificationState
): AgentSetupFigureInbox {
  if (!firstNotification) return { status: 'not-connected' };

  const { delivered } = firstNotification;

  if (!delivered) return { status: 'connected' };

  // An In-App message can have no subject. The name of the workflow that sent it is then its title. The agent can
  // send a workflow other than the one this screen sends.
  const sentBy = liveProgress?.workflows.find((workflow) => workflow.workflowId === delivered.workflowId);
  const title =
    delivered.subject ?? sentBy?.name ?? delivered.workflowId ?? firstNotification.workflow?.name ?? 'Notification';

  return { status: 'delivered', notification: { title, body: delivered.body } };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

// The first two steps are done when the third one shows, so each is one line that says what happened.
function FirstNotificationSteps({
  liveProgress,
  firstNotification,
  appHost,
  onGoToDashboard,
  onNextStep,
}: {
  liveProgress?: AgentSetupLiveProgress;
  firstNotification: FirstNotificationState;
  appHost?: string;
  onGoToDashboard: () => void;
  onNextStep?: () => void;
}) {
  const agent = liveProgress?.agentLabel;
  const { delivered } = firstNotification;
  const through = delivered?.workflowId ? `It ran through ${delivered.workflowId} and landed` : 'It landed';

  return (
    <ol className="flex w-full flex-col">
      <Step
        number={1}
        title="Prompt your agent to install Novu"
        description={`${agent ?? 'Your agent'} created ${plural(liveProgress?.workflows.length ?? 0, 'workflow')} and added <Inbox /> to your app.`}
        isActive
        isDone
      />
      <Step
        number={2}
        title="Run your app and open the Inbox"
        description={appHost ? `Loaded on ${appHost}.` : 'Loaded in your app.'}
        isActive
        isDone
      />
      <Step
        number={3}
        title="Send your first notification"
        description={
          delivered
            ? `${through} in your Inbox. You’re in Development, so nothing reaches real users.`
            : `Send it from here, run the command, or ask ${agent ?? 'your agent'} to send it.`
        }
        isActive
        isDone={Boolean(delivered)}
        isLast
      >
        {delivered ? (
          <DeliveredFirstNotification delivered={delivered} onGoToDashboard={onGoToDashboard} onNextStep={onNextStep} />
        ) : (
          <SendFirstNotification state={firstNotification} />
        )}
      </Step>
    </ol>
  );
}

/** The agent setup screen without its data: the container below gives it the progress and the actions. */
export function AgentSetupView({
  isInboxConnected,
  liveProgress,
  firstNotification,
  appHost,
  onManualSetup,
  onSkip,
  onGoToDashboard,
  onNextStep,
}: AgentSetupViewProps) {
  return (
    <div className={cn('flex min-h-screen w-full self-stretch bg-[#fafafa]', INTER_FEATURES)}>
      <div className="relative z-10 flex min-w-0 flex-1 flex-col bg-white">
        <StoryBackdrop artboardClassName="left-0 top-0" />
        <PanelEdge className="w-9 md:hidden xl:block" />
        <main className="relative flex w-full max-w-[776px] flex-col px-6 py-10 lg:pb-16 lg:pl-[88px] lg:pr-6 lg:pt-[112px]">
          <header className="flex flex-col gap-2">
            <StatusLine status={setupStatus(isInboxConnected, liveProgress, firstNotification)} />
            <div className="flex flex-col gap-1.5">
              <h1 className="text-2xl font-medium leading-8 tracking-[-0.02em] text-[#232529]">
                Add notifications to your app
              </h1>
              <p className="text-[13px] leading-5 text-[#99a0ae]">
                {firstNotification?.delivered
                  ? 'Novu is live in your app.'
                  : firstNotification
                    ? 'Your Inbox is connected. Send a notification to watch it arrive.'
                    : 'Install with your coding agent, or set it up by hand.'}
              </p>
            </div>
          </header>

          {firstNotification ? (
            <div className="mt-7">
              <FirstNotificationSteps
                liveProgress={liveProgress}
                firstNotification={firstNotification}
                appHost={appHost}
                onGoToDashboard={onGoToDashboard}
                onNextStep={onNextStep}
              />
            </div>
          ) : (
            <AgentInstallSteps liveProgress={liveProgress} onManualSetup={onManualSetup} onSkip={onSkip} />
          )}
        </main>
      </div>

      <div className="sticky top-0 hidden h-screen w-[570px] shrink-0 pl-9 xl:block">
        <AgentSetupFigure
          workflow={figureWorkflow(liveProgress, firstNotification)}
          inbox={figureInbox(liveProgress, firstNotification)}
        />
      </div>
    </div>
  );
}

// The steps before the Inbox connects: the prompt, then the agent's live progress.
function AgentInstallSteps({
  liveProgress,
  onManualSetup,
  onSkip,
}: Pick<AgentSetupViewProps, 'liveProgress' | 'onManualSetup' | 'onSkip'>) {
  const agent = liveProgress?.agentLabel;
  const isStalled = liveProgress?.isStalled ?? false;
  const liveDescription = `Stay in ${agent ?? 'your agent'}. Each step shows up here as it happens.`;
  const stalledDescription = `It may be waiting for your OK in ${agent ?? 'your agent'}. Check there, or copy the prompt again.`;

  return (
    <>
      <div className="mt-9 flex flex-col gap-6">
        <MethodSwitch onManualSetup={onManualSetup} />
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
              <AgentProgressCard rows={liveProgress.rows} workflows={liveProgress.workflows} isStalled={isStalled} />
            </Step>
          ) : (
            <Step number={1} title="Prompt your agent to install Novu" isActive>
              <p className="-mt-2 text-[13px] font-medium leading-[1.6] text-[#99a0ae]">
                Paste it into any coding agent. It asks before it changes a file.
              </p>
              <AgentPromptCard />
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
      onManualSetup={onManualSetup}
      onSkip={handleSkip}
      onGoToDashboard={handleGoToDashboard}
      onNextStep={() => telemetry(TelemetryEvent.INBOX_NEXT_STEP_CLICKED, { nextStep: 'mcp', from: 'agent-setup' })}
    />
  );
}
