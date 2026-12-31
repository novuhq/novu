import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { RiArrowRightLine } from 'react-icons/ri';
import { BOOK_DEMO_URL } from '@/components/help-panel/help-links';
import { cn } from '@/utils/ui';

export type OnboardingPath = 'inbox' | 'agents';

type ChoosePathProps = {
  onChoose: (path: OnboardingPath) => void;
  isDisabled?: boolean;
};

const ASSETS = '/images/onboarding/choose-path';
const PROVIDERS = '/images/providers/light/square';

const WINDOW_SHADOW = 'shadow-[0_0_0_1px_#00000014,0_1px_2px_-1px_#00000014,0_2px_4px_0_#0000000a]';
const FLYOUT_SHADOW = 'shadow-[0_0_0_1px_#00000014,0_4px_8px_0_#00000014,0_8px_16px_0_#00000014]';
const CARD_SHADOW = 'shadow-[0_0_0_1px_#0000000a,0_1px_2px_-1px_#00000014,0_2px_4px_0_#0000000a]';
const CARD_HOVER_SHADOW = 'hover:shadow-[0_0_0_1px_#00000014,0_2px_4px_-1px_#00000014,0_8px_16px_0_#0000000f]';

const SHELL = `${ASSETS}/shell`;
// The glow and the clearing are the auth pages' own.
const BACKDROP = '/images/auth/backdrop';

// Everything in the shell is placed on the Figma artboard (1512 x 982), which is centred on the page: `ARTBOARD`
// is its left edge. The copy and the cards sit at the design's own heights, so the shell lines up with them.
const ARTBOARD = 'absolute left-[calc(50%-756px)] top-0 h-[982px] w-[1512px]';

// The backdrop's frame starts 35px above the page.
const BACKDROP_OFFSET = -35;

const GRID_STYLE = {
  backgroundImage:
    'linear-gradient(to right, #fafafa 1px, transparent 1px), linear-gradient(to bottom, #fafafa 1px, transparent 1px)',
  backgroundSize: '48px 48px',
  backgroundPosition: `calc(50% - 756px) ${24 + BACKDROP_OFFSET}px`,
  backgroundRepeat: 'repeat',
} as const;

// Top left corners of the filled grid cells.
const FILLED_CELLS = [
  [96, 168],
  [144, 168],
  [1296, 120],
  [1344, 264],
  [672, 72],
] as const;

// Grid intersections marked with an 11px cross.
const CROSSES = [
  [96, 120],
  [1344, 216],
  [1056, 72],
] as const;

const FINE_GRID_MASK_STYLE = {
  maskImage: `url(${SHELL}/fine-grid-mask.svg)`,
  maskMode: 'alpha',
  maskRepeat: 'no-repeat',
  maskPosition: '51.3px -16.078px',
  maskSize: '2052px 906.63px',
} as const;

// The grid and glow behind the logo. The sheet covers the page from 152px down, so only that band is drawn.
function ShellBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[160px] overflow-hidden">
      <div className="absolute inset-0" style={GRID_STYLE} />
      <div className={ARTBOARD} style={{ top: BACKDROP_OFFSET }}>
        {FILLED_CELLS.map(([left, top]) => (
          <div key={`${left}-${top}`} className="absolute size-12 bg-[#fafafa] opacity-[0.14]" style={{ left, top }} />
        ))}
        {CROSSES.map(([left, top]) => (
          <div key={`${left}-${top}`} className="absolute" style={{ left, top }}>
            <div className="absolute -left-[5px] top-0 h-px w-[11px] bg-[#a1a1aa]" />
            <div className="absolute -top-[5px] left-0 h-[11px] w-px bg-[#a1a1aa]" />
          </div>
        ))}
      </div>

      {/* Amber, magenta and pink glow over a white wash that runs the width of the page. */}
      <div
        className="absolute inset-x-0 h-[730px] overflow-hidden bg-white opacity-75"
        style={{ top: BACKDROP_OFFSET }}
      >
        <div className={ARTBOARD}>
          <div
            className="absolute left-[-596.7px] top-[-184.55px] h-[877.695px] w-[2154.6px]"
            style={FINE_GRID_MASK_STYLE}
          >
            <img alt="" src={`${SHELL}/fine-grid.svg`} className="absolute inset-0 block size-full max-w-none" />
          </div>
          <img
            alt=""
            src={`${BACKDROP}/glow-amber.svg`}
            className="absolute left-[111.6px] top-[-74.4px] block max-w-none"
          />
          <img
            alt=""
            src={`${BACKDROP}/glow-pink.svg`}
            className="absolute left-[437.4px] top-[-157.8px] block max-w-none"
          />
          <img
            alt=""
            src={`${BACKDROP}/glow-magenta.svg`}
            className="absolute left-[269.4px] top-[-167.4px] block max-w-none"
          />
        </div>
      </div>

      {/* A soft white clearing over the middle of the artboard, so the grid and glow fade towards the logo. */}
      <div className={ARTBOARD} style={{ top: BACKDROP_OFFSET }}>
        <img alt="" src={`${BACKDROP}/clearing.svg`} className="absolute left-[16px] top-[-109px] block max-w-none" />
      </div>
    </div>
  );
}

// The white sheet the content sits on: it starts 152px down and rises to 110px in a tab under the logo. The tab is
// the design's own outline (894 x 42.25); the sheet's edge runs on from it to both sides of the page.
const SHEET_TAB_FILL = '0,43 0,42.25 40.635,0 853.334,0 893.964,42.25 893.964,43';
const SHEET_TAB_EDGE = '0,42.75 40.848,0.5 853.121,0.5 893.964,42.75';

function Sheet() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-0 top-[110px] [filter:drop-shadow(0_1px_1px_#0000000f)_drop-shadow(0_2px_4px_#0000000a)]"
    >
      <div className="absolute inset-x-0 bottom-0 top-[42.25px] border-t border-[#e4e4e7] bg-white" />
      <svg
        viewBox="0 0 893.964 43"
        className="absolute left-[calc(50%-446.982px)] top-0 h-[43px] w-[893.964px]"
        fill="none"
      >
        <polygon points={SHEET_TAB_FILL} fill="white" />
        <polyline points={SHEET_TAB_EDGE} stroke="#E4E4E7" strokeWidth="1" />
      </svg>
    </div>
  );
}

// The channels each path reaches, wired to the cards' edges. `trace` is the wire from the card's pad to the node.
const SIGNALS = [
  {
    label: 'In-app',
    provider: 'novu-email',
    node: [85, 299.5],
    pad: [285.5, 459.5],
    trace: { src: 'trace-in-app', left: 150, top: 311.5 },
  },
  {
    label: 'Email',
    provider: 'resend',
    node: [59, 739.5],
    pad: [285.5, 559.5],
    trace: { src: 'trace-email', left: 118, top: 561.5 },
  },
  {
    label: 'Push',
    provider: 'fcm',
    node: [137, 879.5],
    pad: [285.5, 619.5],
    trace: { src: 'trace-push', left: 190, top: 621.5 },
  },
  {
    label: 'Slack',
    provider: 'slack',
    node: [1360, 259.5],
    pad: [1221.5, 429.5],
    trace: { src: 'trace-slack', left: 1224, top: 271.5 },
  },
  {
    label: 'WhatsApp',
    provider: 'whatsapp-business',
    node: [1392, 779.5],
    pad: [1221.5, 579.5],
    trace: { src: 'trace-whatsapp', left: 1224, top: 581.5 },
  },
] as const;

// Drawn only where the artboard fits and the cards sit side by side, since the wires end on the cards' outer edges.
function SignalLayer() {
  return (
    <div aria-hidden className={cn(ARTBOARD, 'pointer-events-none hidden opacity-20 min-[1512px]:block')}>
      {SIGNALS.map(({ label, provider, node, pad, trace }) => (
        <div key={label}>
          <div className="absolute size-[5px] border border-[#e4e4e7] bg-white" style={{ left: pad[0], top: pad[1] }} />
          <img
            alt=""
            src={`${SHELL}/${trace.src}.svg`}
            className="absolute block max-w-none"
            style={{ left: trace.left, top: trace.top }}
          />
          <div
            className="absolute flex items-center gap-1.5 overflow-hidden rounded-full bg-white py-[3px] pl-[3px] pr-2 shadow-[0_1px_2px_0_#0000001f,0_0_0_1px_#00000014]"
            style={{ left: node[0], top: node[1] }}
          >
            <span className="flex size-4 items-center justify-center rounded-lg bg-[#fafafa]">
              <img src={`${PROVIDERS}/${provider}.svg`} alt="" className="size-[9.6px]" />
            </span>
            <span className="font-code text-[10px] uppercase leading-[13px] tracking-[0.4px] text-[#52525b]">
              {label}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function Skeleton({ className }: { className: string }) {
  return <div className={cn('h-1.5 shrink-0 rounded-full bg-[#f4f4f5]', className)} />;
}

function Avatar({ src, className }: { src: string; className?: string }) {
  return <img src={src} alt="" className={cn('size-6 shrink-0 rounded-full object-cover', className)} />;
}

function NovuAvatar() {
  return (
    <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-neutral-100">
      <img src={`${ASSETS}/novu-mark.svg`} alt="" className="size-6" />
    </div>
  );
}

function TriggerChip({ children }: { children: ReactNode }) {
  return (
    <div className="absolute left-[13px] top-[13px] flex items-center gap-1.5 rounded-md bg-white px-2 py-1 shadow-[0_1px_2px_0_#0000001f,0_0_0_1px_#00000014]">
      <span className="size-[5px] rounded-full bg-[#52525b]" />
      <span className="font-code text-[11px] uppercase leading-[1.1] text-[#52525b]">{children}</span>
    </div>
  );
}

function Stage({ children }: { children: ReactNode }) {
  return (
    <div
      aria-hidden
      className="relative h-[292px] w-full overflow-hidden rounded-xl border border-[#e4e4e7] bg-[#fafafa] text-left"
    >
      <div className="absolute left-[33px] top-[39px] h-[220px] w-[380px] rounded-[50%] bg-white opacity-90 blur-[28px]" />
      {children}
      <div className="absolute inset-x-0 top-[194px] h-24 bg-linear-to-b from-[#fafafa00] via-[#fafafaeb] via-75% to-[#fafafa]" />
    </div>
  );
}

function InboxNotification({
  avatar,
  title,
  body,
  time,
  unread = false,
}: {
  avatar: ReactNode;
  title: string;
  body: string;
  time: string;
  unread?: boolean;
}) {
  return (
    <div className="flex w-full items-start gap-2.5 px-3 py-2.5 leading-[1.1]">
      {avatar}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="whitespace-nowrap text-label-xsmall-plus text-[#18181b]">{title}</span>
        <span className="text-[11px] text-[#52525b]">{body}</span>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <span className="text-[11px] text-[#71717a]">{time}</span>
        {unread ? <span className="size-1.5 rounded-full bg-[#dd2450]" /> : null}
      </div>
    </div>
  );
}

function NotificationsScene() {
  return (
    <Stage>
      <div className="absolute left-[23px] top-[53px] h-[272px] w-[400px]">
        <div className={cn('absolute left-0 top-0 w-[360px] overflow-hidden rounded-xl bg-white', WINDOW_SHADOW)}>
          <div className="flex w-full items-center gap-3 border-b border-[#e4e4e7] px-3 py-2.5">
            <div className="flex items-center gap-1.5">
              <img
                src={`${ASSETS}/acme.png`}
                alt=""
                className="size-[18px] rounded-full shadow-[0_1px_2px_0_#0000001f,0_0_0_1px_#00000014]"
              />
              <span className="text-label-xsmall-plus leading-[1.1] text-[#18181b]">Acme</span>
            </div>
            <Skeleton className="w-7" />
            <Skeleton className="w-9" />
            <Skeleton className="w-6" />
            <div className="flex-1" />
            <img src={`${ASSETS}/bell.svg`} alt="" className="size-6 shrink-0" />
            <Avatar src={`${ASSETS}/avatar-user.png`} className="size-5" />
          </div>
          <div className="flex w-full flex-col gap-2.5 px-4 pb-12 pt-4">
            <Skeleton className="w-[120px]" />
            <Skeleton className="w-[220px]" />
            <Skeleton className="w-[180px]" />
            <Skeleton className="w-[200px]" />
          </div>
        </div>
        <div className="absolute left-[-49px] top-[74px] h-24 w-[446px] bg-linear-to-b from-[#fafafa00] via-[#fafafaeb] via-75% to-[#fafafa]" />
        <div
          className={cn(
            'absolute left-[136px] top-[52px] w-[264px] overflow-hidden rounded-xl bg-white',
            FLYOUT_SHADOW
          )}
        >
          <div className="flex w-full items-center justify-between border-b border-[#e4e4e7] px-3 py-2.5 leading-[1.1]">
            <span className="text-label-xsmall-plus text-[#18181b]">Inbox</span>
            <span className="text-[11px] text-[#71717a]">Mark all as read</span>
          </div>
          <InboxNotification
            avatar={<Avatar src={`${ASSETS}/avatar-sophia.png`} />}
            title="Sophia mentioned you"
            body="“Can we ship this Friday?”"
            time="2m"
            unread
          />
          <InboxNotification
            avatar={<Avatar src={`${ASSETS}/avatar-wei.png`} />}
            title="Wei approved your PR"
            body="acme/web #482"
            time="14m"
            unread
          />
          <InboxNotification
            avatar={<NovuAvatar />}
            title="Your export is ready"
            body="Q3 usage report, 2.4 MB"
            time="1h"
          />
        </div>
      </div>
      <TriggerChip>{"novu.trigger('comment.mention')"}</TriggerChip>
    </Stage>
  );
}

function AgentsScene() {
  return (
    <Stage>
      <div className="absolute left-[23px] top-[51px] h-[272px] w-[400px]">
        <div className={cn('absolute left-[92px] top-0 w-[300px] overflow-hidden rounded-xl bg-white', WINDOW_SHADOW)}>
          <div className="flex w-full items-center gap-1.5 border-b border-[#e4e4e7] px-3 py-2.5">
            <img src={`${ASSETS}/whatsapp.svg`} alt="" className="size-3.5 shrink-0" />
            <span className="text-label-xsmall-plus leading-[1.1] text-[#18181b]">Acme Support</span>
          </div>
          <div className="flex w-full flex-col gap-2 px-3 pb-10 pt-3">
            <Skeleton className="w-[140px]" />
            <Skeleton className="w-[180px]" />
          </div>
        </div>
        <div className="absolute left-[9px] top-[17px] h-24 w-[446px] bg-linear-to-b from-[#fbfbfb00] via-[#fafafaeb] via-75% to-[#fefefe]" />
        <div className={cn('absolute left-0 top-16 w-[320px] overflow-hidden rounded-xl bg-white', FLYOUT_SHADOW)}>
          <div className="flex w-full items-center gap-1.5 border-b border-[#e4e4e7] px-3 py-2.5">
            <img src={`${PROVIDERS}/slack.svg`} alt="" className="size-3.5 shrink-0" />
            <span className="text-label-xsmall-plus leading-[1.1] text-[#18181b]"># support</span>
          </div>
          <div className="flex w-full items-start gap-2.5 px-3 py-2.5">
            <Avatar src={`${ASSETS}/avatar-matthew.png`} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-[1.1]">
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-label-xsmall-plus text-[#18181b]">Matthew</span>
                <span className="text-[11px] text-[#71717a]">10:41</span>
              </div>
              <span className="text-xs text-[#52525b]">Where is order 4821? It was due yesterday.</span>
            </div>
          </div>
          <div className="flex w-full items-start gap-2.5 px-3 py-2.5">
            <NovuAvatar />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-center gap-1.5 whitespace-nowrap leading-[1.1]">
                <span className="text-label-xsmall-plus text-[#18181b]">Acme Agent</span>
                <span className="rounded bg-[#fafafa] px-1 py-px text-[11px] text-[#52525b]">APP</span>
                <span className="text-[11px] text-[#71717a]">10:41</span>
              </div>
              <span className="text-xs leading-[1.6] text-[#52525b]">
                It left the warehouse this morning and arrives Thursday. Want tracking updates here?
              </span>
            </div>
          </div>
        </div>
      </div>
      <TriggerChip>{"on('message.received')"}</TriggerChip>
    </Stage>
  );
}

type PathCardProps = {
  scene: ReactNode;
  title: string;
  description: string;
  providers: string[];
  cta: string;
  onClick: () => void;
  isDisabled?: boolean;
};

function PathCard({ scene, title, description, providers, cta, onClick, isDisabled }: PathCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isDisabled}
      className={cn(
        'group flex w-full max-w-[456px] cursor-pointer flex-col items-start overflow-hidden rounded-2xl bg-white px-1 pt-1 text-left',
        'transition-shadow duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181b]',
        'disabled:cursor-default disabled:opacity-70',
        CARD_SHADOW,
        CARD_HOVER_SHADOW
      )}
    >
      {scene}
      <div className="flex w-full flex-col gap-1 px-5 pb-[18px] pt-[18px]">
        <span className="text-label-large-plus leading-[1.1] text-[#18181b]">{title}</span>
        <span className="text-[13px] leading-[1.6] text-[#71717a]">{description}</span>
      </div>
      <div className="flex w-full items-center justify-between border-t border-[#18181b0f] px-4 py-3">
        <div className="flex items-center gap-1.5">
          {providers.map((provider) => (
            <span
              key={provider}
              className="flex size-5 items-center justify-center rounded-md border border-[#e4e4e7] bg-white"
            >
              <img src={`${PROVIDERS}/${provider}.svg`} alt="" className="size-3" />
            </span>
          ))}
        </div>
        <span className="flex items-center gap-1 text-label-small-plus text-[#52525b] transition-colors group-hover:text-[#18181b]">
          {cta}
          <RiArrowRightLine className="size-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </button>
  );
}

// The page needs 867px from the logo to the bottom padding when the cards sit side by side (from 1024px wide).
const FIT_HEIGHT = 867;
const SIDE_BY_SIDE_WIDTH = 1024;
// Below this the copy gets too small to read, so a shorter window scrolls instead.
const MIN_SCALE = 0.8;

function getFitScale(): number {
  if (typeof window === 'undefined' || window.innerWidth < SIDE_BY_SIDE_WIDTH) return 1;

  return Math.min(1, Math.max(MIN_SCALE, window.innerHeight / FIT_HEIGHT));
}

// On a window too short for the page, the whole page (shell included, so it stays aligned) is scaled down to fit
// rather than scrolled. Stacked cards on a narrow window are left to scroll.
function useFitScale(): number {
  const [scale, setScale] = useState(getFitScale);

  useEffect(() => {
    const update = () => setScale(getFitScale());

    window.addEventListener('resize', update);

    return () => window.removeEventListener('resize', update);
  }, []);

  return scale;
}

type PathShellProps = {
  children: ReactNode;
  style?: CSSProperties;
};

/**
 * The page of the onboarding paths: the grid and glow behind the logo, the white sheet under it and the channel
 * nodes at the sides. The path chooser and the conversational agents setup both sit on it.
 */
export function PathShell({ children, style }: PathShellProps) {
  return (
    <div
      className="relative flex min-h-screen w-full flex-col items-center overflow-x-clip bg-white px-6 pb-12"
      style={style}
    >
      <ShellBackdrop />
      <Sheet />
      {/* The artboard is 982px tall: clipped to the page so it never adds a scrollbar on a shorter window. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <SignalLayer />
      </div>
      <img src="/images/novu-logo-dark.svg" alt="Novu" className="relative mt-10 h-6 w-24" />
      {children}
    </div>
  );
}

export function ChoosePath({ onChoose, isDisabled }: ChoosePathProps) {
  const scale = useFitScale();

  return (
    <PathShell
      // `zoom` scales the viewport units too, so the full-window height is restated in the scaled space.
      style={scale < 1 ? { zoom: scale, minHeight: `${100 / scale}vh` } : undefined}
    >
      <div className="relative mt-[141px] flex flex-col items-center gap-2 text-center max-md:mt-16">
        <h1 className="text-2xl font-medium leading-[1.25] tracking-tight text-[#18181b]">
          What do you want to build first?
        </h1>
        <p className="text-sm leading-[1.5] text-[#52525b]">Pick one to start. You can add the other anytime.</p>
      </div>

      <div className="relative mt-12 flex w-full max-w-[936px] flex-col items-center gap-6 lg:flex-row lg:items-stretch">
        <PathCard
          scene={<NotificationsScene />}
          title="Product notifications"
          description="An <Inbox /> in your app, plus email, SMS, push and chat from one workflow."
          providers={['novu-email', 'resend', 'twilio', 'fcm', 'slack']}
          cta="Start with the Inbox"
          onClick={() => onChoose('inbox')}
          isDisabled={isDisabled}
        />
        <PathCard
          scene={<AgentsScene />}
          title="Conversational agents"
          description="Your agent talks to users in WhatsApp, email, Slack and more. Novu runs the channels."
          providers={['slack', 'msteams', 'whatsapp-business']}
          cta="Start with an agent"
          onClick={() => onChoose('agents')}
          isDisabled={isDisabled}
        />
      </div>

      <p className="relative mt-[52px] text-[13px] leading-[1.1] text-[#71717a]">
        Not sure yet?{' '}
        <a
          href={BOOK_DEMO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[#18181b] hover:underline"
        >
          Book a 15-minute walkthrough
        </a>
      </p>
    </PathShell>
  );
}
