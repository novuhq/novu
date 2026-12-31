import { ChannelTypeEnum, EnvironmentTypeEnum } from '@novu/shared';
import type { ReactNode } from 'react';
import { RiArrowRightSLine, RiCheckboxCircleFill } from 'react-icons/ri';
import { PanelEdge, StoryBackdrop } from '@/components/auth/auth-split-layout';
import { useEnvironment } from '@/context/environment/hooks';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { cn } from '@/utils/ui';
import { DeliveredFirstNotification, SendFirstNotification } from './first-notification-step';
import type { FirstNotificationState } from './use-first-notification';

/** The parts the agent setup and the manual setup share: the page, its status line, the method switch and the steps. */

const ASSETS = '/images/onboarding/agent-setup';
const INTER_FEATURES = "[font-feature-settings:'cv09'_1,'ss11'_1,'calt'_0,'liga'_0]";
export const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181b]';

// The Inbox of the user's own app marks the Development In-App integration as connected when it first loads. The
// prompt tells the agent to work on Development, so that environment is watched, whichever one the user has selected.
export function useIsInboxConnected(): boolean | undefined {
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

const STRIPES_STYLE = {
  backgroundImage: 'repeating-linear-gradient(135deg, #00000008 0px, #00000008 5px, transparent 5px, transparent 10px)',
} as const;

export type SetupStatus = { tone: 'waiting' | 'done' | 'connected'; text: string };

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

export type SetupMethod = 'agent' | 'manual';

const SETUP_METHODS: { method: SetupMethod; label: string }[] = [
  { method: 'agent', label: 'Agent setup' },
  { method: 'manual', label: 'Manual setup' },
];

export function MethodSwitch({ method, onChange }: { method: SetupMethod; onChange: (method: SetupMethod) => void }) {
  const item = 'w-[158.5px] rounded-md px-3 py-1.5 text-center text-[13px] font-medium leading-[1.1] whitespace-nowrap';

  return (
    <div className="flex items-start gap-px self-start rounded-[7px] bg-[#f4f4f5] p-px">
      {SETUP_METHODS.map((option) => {
        const isSelected = option.method === method;

        return (
          <button
            key={option.method}
            type="button"
            aria-pressed={isSelected}
            onClick={isSelected ? undefined : () => onChange(option.method)}
            className={cn(
              item,
              isSelected
                ? 'bg-white text-[#18181b] shadow-[0_0_0_1px_#00000014,0_1px_2px_-1px_#00000014,0_2px_4px_0_#0000000a]'
                : 'text-[#71717a] transition-colors hover:text-[#18181b]',
              FOCUS_RING
            )}
          >
            {option.label}
          </button>
        );
      })}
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

export function Step({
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

export function SkipSetup({ onSkip }: { onSkip: () => void }) {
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

// The design is 1512 x 982: a 942px panel, then the 570px drawing. On larger windows both panels grow in that
// proportion, and the copy and its backdrop move together to keep the design's place around the middle of their panel.
const LARGE_SCREEN_ARTBOARD = 'left-0 top-0 xl:left-[max(0px,calc(50%-471px))] xl:top-[max(0px,calc(50vh-491px))]';
const LARGE_SCREEN_COPY = 'xl:pb-10 xl:ml-[max(0px,calc(50%-471px))] xl:pt-[max(112px,calc(50vh-379px))]';

/** The page of both setups: the status, the title and the steps on the left, the drawing on the right. */
export function SetupPage({
  status,
  subtitle,
  figure,
  children,
}: {
  status: SetupStatus;
  subtitle: string;
  figure: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-h-screen w-full self-stretch bg-[#fafafa]', INTER_FEATURES)}>
      <div className="relative z-10 flex min-w-0 flex-1 flex-col bg-white">
        <StoryBackdrop artboardClassName={LARGE_SCREEN_ARTBOARD} />
        <PanelEdge className="w-9 md:hidden xl:block" />
        <main
          className={cn(
            'relative flex w-full max-w-[776px] flex-col px-6 py-10 lg:pb-16 lg:pl-[88px] lg:pr-6 lg:pt-[112px]',
            LARGE_SCREEN_COPY
          )}
        >
          <header className="flex flex-col gap-2">
            <StatusLine status={status} />
            <div className="flex flex-col gap-1.5">
              <h1 className="text-2xl font-medium leading-8 tracking-[-0.02em] text-[#232529]">
                Add notifications to your app
              </h1>
              <p className="text-[13px] leading-5 text-[#99a0ae]">{subtitle}</p>
            </div>
          </header>
          {children}
        </main>
      </div>

      <div className="sticky top-0 hidden h-screen w-[max(570px,37.7vw)] shrink-0 pl-9 xl:block">
        {/* Over the whole panel, its left padding included, so the hatching runs up to the notch. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-50" style={STRIPES_STYLE} />
        {figure}
      </div>
    </div>
  );
}

/** The subtitle of the page, which follows the first notification. */
export function setupSubtitle(firstNotification: FirstNotificationState | undefined): string {
  if (firstNotification?.delivered) return 'Novu is live in your app.';
  if (firstNotification) return 'Your Inbox is connected. Send a notification to watch it arrive.';

  return 'Install with your coding agent, or set it up by hand.';
}

/**
 * The steps once the Inbox is connected. The first two are done, so each is one line that says what happened. The
 * third one sends the first notification, then shows that it was delivered.
 */
export function FirstNotificationSteps({
  doneSteps,
  sendDescription,
  firstNotification,
  onGoToDashboard,
  onNextStep,
}: {
  doneSteps: [{ title: string; description: string }, { title: string; description: string }];
  /** What the third step says before the notification is delivered. */
  sendDescription: string;
  firstNotification: FirstNotificationState;
  onGoToDashboard: () => void;
  onNextStep?: () => void;
}) {
  const { delivered } = firstNotification;
  const through = delivered?.workflowId ? `It ran through ${delivered.workflowId} and landed` : 'It landed';

  return (
    <ol className="flex w-full flex-col">
      {doneSteps.map((step, index) => (
        <Step key={step.title} number={index + 1} title={step.title} description={step.description} isActive isDone />
      ))}
      <Step
        number={3}
        title="Send your first notification"
        description={
          delivered
            ? `${through} in your Inbox. You’re in Development, so nothing reaches real users.`
            : sendDescription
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
