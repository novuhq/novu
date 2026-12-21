import { ChannelTypeEnum, EnvironmentTypeEnum } from '@novu/shared';
import { type ReactNode, useEffect, useRef } from 'react';
import { RiArrowRightSLine, RiCheckboxCircleFill } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import { PanelEdge, StoryBackdrop } from '@/components/auth/auth-split-layout';
import { useEnvironment } from '@/context/environment/hooks';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { useTelemetry } from '@/hooks/use-telemetry';
import { ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';
import { AgentPromptCard } from './agent-prompt-card';
import { AgentSetupFigure } from './agent-setup-figure';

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

function StatusLine({ isConnected }: { isConnected: boolean }) {
  return (
    <div className="flex items-center gap-1 text-[13px] font-medium leading-5 tracking-[-0.006em] text-[#52525b]">
      {isConnected ? (
        <RiCheckboxCircleFill className="size-3.5 shrink-0 text-[#347868]" />
      ) : (
        <img
          src={`${ASSETS}/loader-fill.svg`}
          alt=""
          className="size-3.5 shrink-0 animate-spin [animation-duration:3s] motion-reduce:animate-none"
        />
      )}
      <span aria-live="polite">{isConnected ? 'Your Inbox is connected' : 'Waiting for your Inbox to load'}</span>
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
  isActive,
  isLast = false,
  children,
}: {
  number: number;
  title: string;
  isActive: boolean;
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
        <StepNumber isActive={isActive}>{number}</StepNumber>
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
              isActive ? 'text-[#18181b]' : 'text-[#52525b]'
            )}
          >
            {title}
          </h2>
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

type AgentSetupViewProps = AgentSetupProps & {
  isInboxConnected: boolean;
  onSkip: () => void;
};

/** The agent setup screen without its data: the container below gives it the Inbox state and the actions. */
export function AgentSetupView({ isInboxConnected, onManualSetup, onSkip }: AgentSetupViewProps) {
  return (
    <div className={cn('flex min-h-screen w-full self-stretch bg-[#fafafa]', INTER_FEATURES)}>
      <div className="relative z-10 flex min-w-0 flex-1 flex-col bg-white">
        <StoryBackdrop artboardClassName="left-0 top-0" />
        <PanelEdge className="w-9 md:hidden xl:block" />
        <main className="relative flex w-full max-w-[776px] flex-col px-6 py-10 lg:pb-16 lg:pl-[88px] lg:pr-6 lg:pt-[112px]">
          <header className="flex flex-col gap-2">
            <StatusLine isConnected={isInboxConnected} />
            <div className="flex flex-col gap-1.5">
              <h1 className="text-2xl font-medium leading-8 tracking-[-0.02em] text-[#232529]">
                Add notifications to your app
              </h1>
              <p className="text-[13px] leading-5 text-[#99a0ae]">
                Install with your coding agent, or set it up by hand.
              </p>
            </div>
          </header>

          <div className="mt-9 flex flex-col gap-6">
            <MethodSwitch onManualSetup={onManualSetup} />
            <ol className="flex w-full flex-col">
              <Step number={1} title="Prompt your agent to install Novu" isActive>
                <p className="-mt-2 text-[13px] font-medium leading-[1.6] text-[#99a0ae]">
                  Paste it into any coding agent. It asks before it changes a file.
                </p>
                <AgentPromptCard />
              </Step>
              <Step number={2} title="Run your app and open the Inbox" isActive={false} isLast />
            </ol>
          </div>

          <SkipSetup onSkip={onSkip} />
        </main>
      </div>

      <div className="sticky top-0 hidden h-screen w-[570px] shrink-0 pl-9 xl:block">
        <AgentSetupFigure />
      </div>
    </div>
  );
}

/** The first screen of the Product notifications path: the prompt for the user's coding agent. */
export function AgentSetup({ onManualSetup }: AgentSetupProps) {
  const navigate = useNavigate();
  const telemetry = useTelemetry();
  const isInboxConnected = useIsInboxConnected();
  const { currentEnvironment, environments, switchEnvironment } = useEnvironment();
  const developmentEnvironment = environments?.find((environment) => environment.type === EnvironmentTypeEnum.DEV);
  const wasWaiting = useRef(false);

  // Move on only when the Inbox connects while this screen is open, so an organization whose Inbox was connected
  // before can still read the screen.
  useEffect(() => {
    if (isInboxConnected === false) {
      wasWaiting.current = true;

      return;
    }

    if (isInboxConnected && wasWaiting.current) {
      // The next screens work on the selected environment, so select the one that just connected.
      if (developmentEnvironment && currentEnvironment?._id !== developmentEnvironment._id) {
        switchEnvironment(developmentEnvironment.slug);
      }

      void navigate(ROUTES.INBOX_EMBED);
    }
  }, [isInboxConnected, navigate, developmentEnvironment, currentEnvironment?._id, switchEnvironment]);

  const handleSkip = () => {
    telemetry(TelemetryEvent.SKIP_ONBOARDING_CLICKED, { usecase: 'inbox', skippedFrom: 'agent-setup' });
    void navigate(ROUTES.WELCOME);
  };

  return (
    <AgentSetupView isInboxConnected={isInboxConnected === true} onManualSetup={onManualSetup} onSkip={handleSkip} />
  );
}
