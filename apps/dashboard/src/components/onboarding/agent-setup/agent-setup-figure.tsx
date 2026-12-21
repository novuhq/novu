import type { ReactNode } from 'react';
import { RiArrowDownSFill, RiMoreFill, RiSettingsLine } from 'react-icons/ri';
import { cn } from '@/utils/ui';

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
  icon: string;
  title: string;
  subtitle: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={cn('-mb-[3px] flex w-[300px] flex-col overflow-hidden rounded-xl bg-white', CARD_SHADOW)}>
      <div className="flex w-full items-center gap-2.5 p-2.5">
        <img src={`${ASSETS}/${icon}`} alt="" className="size-7 shrink-0" />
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

function Workflow() {
  return (
    <div className="absolute left-0 top-0 h-[408.5px] w-[340px]" style={fadeMask('workflow-mask.svg', '340px 408.5px')}>
      <div className="absolute left-5 top-[48.5px] flex flex-col items-center opacity-75">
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
        <div className={cn('-mb-[3px] flex items-center gap-2 rounded-2xl bg-white py-[5px] pl-1.5 pr-3', CARD_SHADOW)}>
          <img src={`${ASSETS}/channel-delay.svg`} alt="" className="size-[22px] shrink-0" />
          <span className="text-[13px] font-medium leading-[1.1] text-[#18181b]">Wait</span>
          <span className="text-[13px] leading-[1.1] text-[#71717a]">1 hour</span>
        </div>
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
      </div>
    </div>
  );
}

function InboxPreview() {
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
        <span className="relative text-[#0e121b]">
          All
          <img
            src={`${ASSETS}/tab-line.svg`}
            alt=""
            className="absolute -bottom-2 left-0 block h-0.5 w-full max-w-none"
          />
        </span>
        <span className="text-[#646464]">Alerts</span>
        <span className="text-[#646464]">Updates</span>
      </div>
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
              className="rounded-md border border-[#ffffff1f] px-3 py-1 text-white shadow-[0_0_0_0.5px_#347868]"
              style={{
                backgroundImage:
                  'linear-gradient(180deg, #ffffff29 20.737%, #ffffff00 100%), linear-gradient(90deg, #347868 0%, #347868 100%)',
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
    </div>
  );
}

const STRIPES_STYLE = {
  backgroundImage: 'repeating-linear-gradient(135deg, #00000008 0px, #00000008 5px, transparent 5px, transparent 10px)',
} as const;

/** The right panel of the agent setup screen: a workflow in Novu wired to the Inbox in the user's app. */
export function AgentSetupFigure() {
  return (
    <div aria-hidden className="relative flex size-full items-center justify-center overflow-hidden">
      <div className="absolute inset-0 opacity-50" style={STRIPES_STYLE} />
      {/* The design's own 530 x 806.5 drawing: every position inside is the design's. */}
      <div className="relative h-[806.5px] w-[530px] shrink-0">
        <Label className="absolute left-5 top-[22px] w-[300px]">
          <span className="text-[#52525b]">IN NOVU</span>
          <span className="text-[#a1a1aa]">WORKFLOW</span>
          <span className="h-px min-w-px flex-1 bg-[#18181b14]" />
        </Label>
        <Label className="absolute left-[335px] top-[134.5px] w-[155px]">
          <span className="text-[#52525b]">IN YOUR APP</span>
          <span className="text-[#a1a1aa]">{'<INBOX />'}</span>
        </Label>
        <Workflow />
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
              <span className="text-[#a1a1aa]">NOT CONNECTED</span>
              <span className="h-px w-[66px] shrink-0 bg-[#18181b0a]" />
            </Label>
            <InboxPreview />
          </div>
        </div>
      </div>
    </div>
  );
}
