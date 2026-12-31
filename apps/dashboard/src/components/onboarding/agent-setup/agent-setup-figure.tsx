import { StepTypeEnum } from '@novu/shared';
import type { ReactNode } from 'react';
import { RiArrowDownSFill, RiMoreFill, RiSettingsLine } from 'react-icons/ri';
import { STEP_TYPE_TO_ICON } from '@/components/icons/utils';
import { useOrganizationBrandButtonColor } from '@/hooks/use-organization-brand-button-color';
import { STEP_TYPE_LABELS } from '@/utils/constants';
import { cn } from '@/utils/ui';
import type { LiveInbox } from './live-inbox';
import { LiveInboxPreview } from './live-inbox-preview';

const ASSETS = '/images/onboarding/agent-setup';

const CARD_SHADOW = 'shadow-[0_0_0_1px_#00000014,0_1px_2px_-1px_#00000014,0_2px_4px_0_#0000000a]';

function fadeMask(src: string, size: string, position = '0 0') {
  return {
    maskImage: `url(${ASSETS}/${src})`,
    maskMode: 'alpha',
    maskRepeat: 'no-repeat',
    maskSize: size,
    maskPosition: position,
  } as const;
}

function Label({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'font-code flex items-center gap-2.5 overflow-hidden whitespace-nowrap text-xs leading-[1.1]',
        className
      )}
    >
      {children}
    </div>
  );
}

function StepCard({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: string | ReactNode;
  title: string;
  subtitle: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={cn('-mb-[3px] flex w-[300px] flex-col overflow-hidden rounded-xl bg-white', CARD_SHADOW)}>
      <div className="flex w-full items-center gap-2.5 p-2.5">
        {typeof icon === 'string' ? <img src={`${ASSETS}/${icon}`} alt="" className="size-7 shrink-0" /> : icon}
        <div className="flex min-w-0 flex-1 flex-col gap-px whitespace-nowrap">
          <span className="text-[13px] font-medium leading-[1.1] text-[#18181b]">{title}</span>
          {subtitle}
        </div>
      </div>
      {children}
    </div>
  );
}

function Connector() {
  return <img src={`${ASSETS}/connector.svg`} alt="" className="-mb-[3px] block h-[35.5px] w-[7px] max-w-none" />;
}

function WorkflowFrame({ children }: { children: ReactNode }) {
  return (
    <div className="absolute left-0 top-0 h-[408.5px] w-[340px]" style={fadeMask('workflow-mask.svg', '340px 408.5px')}>
      <div className="absolute left-5 top-[48.5px] flex flex-col items-center opacity-75">{children}</div>
    </div>
  );
}

function WaitPill({ label, detail }: { label: string; detail?: string }) {
  return (
    <div className={cn('-mb-[3px] flex items-center gap-2 rounded-2xl bg-white py-[5px] pl-1.5 pr-3', CARD_SHADOW)}>
      <img src={`${ASSETS}/channel-delay.svg`} alt="" className="size-[22px] shrink-0" />
      <span className="text-[13px] font-medium leading-[1.1] text-[#18181b]">{label}</span>
      {detail ? <span className="text-[13px] leading-[1.1] text-[#71717a]">{detail}</span> : null}
    </div>
  );
}

// The demo workflow of the screen before an agent connects.
function DemoWorkflow() {
  return (
    <WorkflowFrame>
      <StepCard
        icon="channel-trigger.svg"
        title="Trigger"
        subtitle={<span className="font-code text-[11px] leading-[1.8] text-[#71717a]">onboarding_workflow</span>}
      />
      <Connector />
      <StepCard
        icon="channel-in-app.svg"
        title="In-app step"
        subtitle={<span className="text-xs leading-[1.6] text-[#71717a]">Welcome message</span>}
      />
      <Connector />
      <WaitPill label="Wait" detail="1 hour" />
      <Connector />
      <StepCard
        icon="channel-email.svg"
        title="Email Follow-up"
        subtitle={<span className="text-xs leading-[1.6] text-[#71717a]">Follow-up message</span>}
      >
        <div className="w-full px-1.5 pb-1.5">
          <div className="w-full truncate rounded-lg bg-[#fafafa] px-2.5 pb-[9px] pt-2 text-xs font-medium leading-[1.1] text-[#18181b]">
            You have an unread message
          </div>
        </div>
      </StepCard>
    </WorkflowFrame>
  );
}

export type AgentSetupFigureWorkflow = {
  workflowId: string;
  name: string;
  stepTypes: StepTypeEnum[];
  /** `1 OF 3 FROM GROK BUILD`: which of the agent's workflows this is. */
  caption: string;
};

const STEP_ICON_FILES: Partial<Record<StepTypeEnum, string>> = {
  [StepTypeEnum.IN_APP]: 'channel-in-app.svg',
  [StepTypeEnum.EMAIL]: 'channel-email.svg',
};

const WAIT_STEP_LABELS: Partial<Record<StepTypeEnum, string>> = {
  [StepTypeEnum.DELAY]: 'Wait',
  [StepTypeEnum.DIGEST]: 'Digest',
  [StepTypeEnum.THROTTLE]: 'Throttle',
};

// The drawing fades out below the third step, so more steps than this would not be seen.
const MAX_PREVIEW_STEPS = 3;

function StepIcon({ type }: { type: StepTypeEnum }) {
  const file = STEP_ICON_FILES[type];

  if (file) return <img src={`${ASSETS}/${file}`} alt="" className="size-7 shrink-0" />;

  const Icon = STEP_TYPE_TO_ICON[type];

  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#f4f4f5] text-[#52525b]">
      <Icon className="size-4" />
    </span>
  );
}

// A workflow the agent created: its trigger and its first steps, by type. The content of the steps is not shown.
function AgentWorkflow({ workflow }: { workflow: AgentSetupFigureWorkflow }) {
  const steps = workflow.stepTypes.slice(0, MAX_PREVIEW_STEPS);

  return (
    <WorkflowFrame>
      <StepCard
        icon="channel-trigger.svg"
        title="Trigger"
        subtitle={
          <span className="font-code truncate text-[11px] leading-[1.8] text-[#71717a]">{workflow.workflowId}</span>
        }
      />
      {steps.map((type, index) => {
        const waitLabel = WAIT_STEP_LABELS[type];

        return (
          // A workflow can have two steps of one type, and the list is not reordered, so the index is part of the key.
          <div key={`${type}-${index}`} className="flex flex-col items-center">
            <Connector />
            {waitLabel ? (
              <WaitPill label={waitLabel} />
            ) : (
              <StepCard
                icon={<StepIcon type={type} />}
                title={`${STEP_TYPE_LABELS[type]} step`}
                subtitle={<span className="truncate text-xs leading-[1.6] text-[#71717a]">{workflow.name}</span>}
              />
            )}
          </div>
        );
      })}
    </WorkflowFrame>
  );
}

/** What the Inbox of the user's app shows: nothing yet, a connected Inbox that waits, or the delivered notification. */
export type AgentSetupFigureInbox =
  | { status: 'not-connected' }
  | { status: 'connected'; live?: LiveInbox }
  | { status: 'delivered'; notification: { title: string; body?: string }; live?: LiveInbox };

function InboxPreview({
  isListening,
  delivered,
  buttonColor,
}: {
  isListening: boolean;
  delivered?: { title: string; body?: string };
  buttonColor?: string;
}) {
  return (
    <div className="flex h-[480px] w-[375px] flex-col overflow-hidden rounded-lg border border-[#e1e4ea] bg-white [font-feature-settings:'cv09'_1,'ss11'_1,'calt'_0,'liga'_0]">
      <div className="flex w-full items-center justify-between bg-[#fbfbfb] px-4 pb-2 pt-3">
        <div className="flex items-center gap-0.5">
          <span className="text-base font-medium leading-6 tracking-[-0.011em] text-[#0e121b]">Inbox</span>
          <RiArrowDownSFill className="size-5 text-[#0e121b]" />
        </div>
        <div className="flex h-5 items-center gap-3 text-[#525866]">
          <RiMoreFill className="size-5" />
          <RiSettingsLine className="size-5" />
        </div>
      </div>
      <div className="flex w-full items-center gap-6 border-b border-[#e1e4ea] bg-[#fbfbfb] px-4 py-2 text-sm font-medium leading-5 tracking-[-0.006em]">
        <span className="relative flex items-center gap-1 text-[#0e121b]">
          All
          {delivered ? (
            <span className="flex h-4 items-center justify-center overflow-hidden rounded-full bg-[#fb3748] p-0.5">
              <span className="w-3 text-center text-[11px] font-medium leading-3 tracking-[0.02em] text-white">1</span>
            </span>
          ) : null}
          <img
            src={`${ASSETS}/tab-line.svg`}
            alt=""
            className="absolute -bottom-2 left-0 block h-0.5 w-full max-w-none"
          />
        </span>
        <span className="text-[#646464]">Alerts</span>
        <span className="text-[#646464]">Updates</span>
      </div>
      {delivered ? (
        <DeliveredNotification title={delivered.title} body={delivered.body} />
      ) : isListening ? (
        <div className="flex w-full flex-col items-center px-4 pt-[52px] text-center">
          <img
            src={`${ASSETS}/loader-fill.svg`}
            alt=""
            className="size-4 animate-spin [animation-duration:3s] motion-reduce:animate-none"
          />
          <p className="mt-2 text-sm font-medium leading-5 tracking-[-0.006em] text-[#0e121b]">
            Listening for your first notification
          </p>
          <p className="mt-1.5 text-xs leading-4 text-[#525866]">It shows up here the moment you send it.</p>
        </div>
      ) : (
        <DemoNotification buttonColor={buttonColor} />
      )}
    </div>
  );
}

// The notification the user's app received. Its text is the text of the real message.
function DeliveredNotification({ title, body }: { title: string; body?: string }) {
  return (
    <div className="flex w-full items-start gap-3 border-b border-[#f2f5f8] bg-[#34786805] p-4">
      <img src={`${ASSETS}/user-profile.svg`} alt="" className="size-8 shrink-0 rounded-full bg-[#e1e4ea]" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-start justify-between gap-1.5">
            <span className="line-clamp-2 min-w-0 text-sm font-medium leading-5 tracking-[-0.006em] text-[#0e121b]">
              {title}
            </span>
            <span className="flex h-5 shrink-0 items-center px-1">
              <img src={`${ASSETS}/unread.svg`} alt="" className="size-1.5" />
            </span>
          </div>
          {body ? (
            <p className="line-clamp-3 break-words text-[13px] font-medium leading-[1.6] text-[#646464] opacity-90">
              {body}
            </p>
          ) : null}
        </div>
        <span className="text-xs leading-4 text-[#646464] opacity-50">Just now</span>
      </div>
    </div>
  );
}

// The Inbox's own green, used until the organization's brand color is known and when it has none.
const DEFAULT_BUTTON_COLOR = '#347868';

function DemoNotification({ buttonColor = DEFAULT_BUTTON_COLOR }: { buttonColor?: string }) {
  return (
    <div className="flex w-full items-start gap-3 border-b border-[#f2f5f8] bg-[#34786805] p-4">
      <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#f4f5f6]">
        <img src={`${ASSETS}/novu.svg`} alt="" className="size-6" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium leading-5 tracking-[-0.006em] text-[#0e121b]">
              Welcome to Acme, Sam
            </span>
            <span className="flex items-center px-1">
              <img src={`${ASSETS}/unread.svg`} alt="" className="size-1.5" />
            </span>
          </div>
          <p className="text-[13px] font-medium leading-[1.6] text-[#646464] opacity-90">
            Your organization is ready. Invite your team to start working together.
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm font-medium leading-5 tracking-[-0.006em]">
          <span
            className="rounded-md border border-[#ffffff1f] px-3 py-1 text-white"
            style={{
              backgroundColor: buttonColor,
              backgroundImage: 'linear-gradient(180deg, #ffffff29 20.737%, #ffffff00 100%)',
              boxShadow: `0 0 0 0.5px ${buttonColor}`,
            }}
          >
            {'Implement <Inbox />'}
          </span>
          <span className="rounded-md border border-[#b0b0b01f] bg-white px-3 py-1 text-[#646464] shadow-[0_0_0_0.5px_#e1e4ea]">
            Read docs
          </span>
        </div>
        <span className="text-xs leading-4 text-[#646464] opacity-50">Just now</span>
      </div>
    </div>
  );
}

/**
 * The right panel of the agent setup screen: a workflow in Novu wired to the Inbox in the user's app. Without a
 * `workflow` it is the demo drawing. With one, it shows that workflow and an Inbox that waits for its notification.
 * `inbox` tells if the Inbox of the user's app is connected, and gives the notification it received. With `live`
 * it also says how to open that Inbox here, and the real Inbox takes the place of the drawn one.
 */
export function AgentSetupFigure({
  workflow,
  inbox = { status: 'not-connected' },
}: {
  workflow?: AgentSetupFigureWorkflow;
  inbox?: AgentSetupFigureInbox;
}) {
  const buttonColor = useOrganizationBrandButtonColor();
  const drawnInbox = (
    <InboxPreview
      buttonColor={buttonColor}
      isListening={Boolean(workflow)}
      delivered={inbox.status === 'delivered' ? inbox.notification : undefined}
    />
  );
  // Once the user's app loaded the Inbox, the real one is shown in place of the drawing, with the look of that app.
  const live = inbox.status === 'not-connected' ? undefined : inbox.live;

  return (
    <div aria-hidden className="relative flex size-full items-center justify-center overflow-hidden">
      {/* The design's own 530 x 806.5 drawing: every position inside is the design's. */}
      <div className="relative h-[806.5px] w-[530px] shrink-0">
        <Label className="absolute left-5 top-[22px] w-[300px]">
          <span className="text-[#52525b]">IN NOVU</span>
          <span className="text-[#a1a1aa]">WORKFLOW</span>
          {workflow ? <span className="truncate text-[#a1a1aa]">{workflow.caption}</span> : null}
          <span className="h-px min-w-px flex-1 bg-[#18181b14]" />
        </Label>
        <Label className="absolute left-[335px] top-[134.5px] w-[155px]">
          <span className="text-[#52525b]">IN YOUR APP</span>
          <span className="text-[#a1a1aa]">{'<INBOX />'}</span>
        </Label>
        {workflow ? <AgentWorkflow workflow={workflow} /> : <DemoWorkflow />}
        <img
          src={`${ASSETS}/wire.svg`}
          alt=""
          className="absolute left-[316px] top-[154.5px] block h-[216.5px] w-[138px] max-w-none"
        />
        <div
          className="absolute left-[75px] top-[286.5px] h-[520px] w-[455px]"
          style={fadeMask('inbox-mask.svg', '455px 520px')}
        >
          <div
            className="absolute left-10 top-[56.5px] flex w-[375px] flex-col gap-[11px]"
            style={fadeMask('inbox-mask.svg', '455px 520px', '-40px -16.5px')}
          >
            <Label className="w-full">
              <span className="text-[#52525b]">IN YOUR APP</span>
              <span className="text-[#a1a1aa]">{'<INBOX />'}</span>
              {inbox.status === 'not-connected' ? (
                <span className="text-[#a1a1aa]">NOT CONNECTED</span>
              ) : (
                <span className="flex items-center gap-1.5 text-[#a1a1aa]">
                  <img src={`${ASSETS}/status-dot.svg`} alt="" className="size-[5px] shrink-0" />
                  {inbox.status === 'delivered' ? '1 DELIVERED' : 'CONNECTED'}
                </span>
              )}
              <span className="h-px w-[66px] shrink-0 bg-[#18181b0a]" />
            </Label>
            {live ? <LiveInboxPreview inbox={live} fallback={drawnInbox} /> : drawnInbox}
          </div>
        </div>
      </div>
    </div>
  );
}
