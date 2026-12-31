import type { ReactNode } from 'react';
import { RiLoader4Line } from 'react-icons/ri';
import { SUPPORT_EMAIL } from '@/config';
import { cn } from '@/utils/ui';
import { AuthSideBanner } from './auth-side-banner';

const FOOTER_LINKS = [
  { label: 'Privacy Policy', href: 'https://novu.co/privacy' },
  { label: 'Support', href: `mailto:${SUPPORT_EMAIL}` },
  { label: 'Docs', href: 'https://docs.novu.co' },
] as const;

// The story panel bulges 42px into the form panel along the middle of its right edge. Drawn in a 42 x 982 box that
// stretches to the panel height, so the y values are the design's at 982px.
const NOTCH_FILL = '0,0 0,200 42,227 42,756 0,783 0,982';
const NOTCH_EDGE = '0,0 0,200 42,227 42,756 0,783 0,982';

export function PanelEdge({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 42 982"
      preserveAspectRatio="none"
      className={cn('pointer-events-none absolute left-full top-0 hidden h-full w-[42px] md:block', className)}
    >
      <polygon points={NOTCH_FILL} fill="white" />
      <polyline points={NOTCH_EDGE} fill="none" stroke="#E4E4E7" strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// The backdrop is drawn on the Figma artboard (1512 x 982), so every position below is the design's own. From md up
// the artboard is locked to the story: its seam sits on the panel's right edge and its middle on the panel's middle, so
// the grid, glow and clearing keep the same relation to each other and to the copy at any window size. The grid is
// 48px, offset 24px down; BLEED (a multiple of 48) carries it past the artboard to fill larger panels.
const BLEED = 2880;

const GRID_STYLE = {
  backgroundImage:
    'linear-gradient(to right, #f8f8f8 1px, transparent 1px), linear-gradient(to bottom, #f8f8f8 1px, transparent 1px)',
  backgroundSize: '48px 48px',
  backgroundPosition: '0 24px',
} as const;

// Top left corners of the filled grid cells.
const FILLED_CELLS = [
  [96, 168],
  [144, 168],
  [672, 72],
  [48, 648],
  [240, 840],
  [768, 936],
] as const;

// Grid intersections marked with an 11px cross.
const CROSSES = [
  [96, 120],
  [192, 744],
  [432, 936],
  [1056, 72],
] as const;

const FINE_GRID_MASK_STYLE = {
  maskImage: 'url(/images/auth/backdrop/fine-grid-mask.svg)',
  maskMode: 'alpha',
  maskRepeat: 'no-repeat',
  maskPosition: '25.65px -8.039px',
  maskSize: '1026px 453.315px',
} as const;

const BACKDROP_ASSETS = '/images/auth/backdrop';

// The auth pages lock the artboard's seam to the panel's right edge.
const SEAM_ARTBOARD = 'left-0 top-0 md:left-[calc(100%-756px)] md:top-[calc(50%-491px)]';

/** The grid, glow and clearing behind a panel. `artboardClassName` places the 1512 x 982 artboard in the panel. */
export function StoryBackdrop({ artboardClassName = SEAM_ARTBOARD }: { artboardClassName?: string }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className={cn('absolute h-[982px] w-[1512px]', artboardClassName)}>
        <div className="absolute" style={{ ...GRID_STYLE, inset: -BLEED }} />
        {FILLED_CELLS.map(([left, top]) => (
          <div key={`${left}-${top}`} className="absolute size-12 bg-[#fafafa] opacity-70" style={{ left, top }} />
        ))}
        {CROSSES.map(([left, top]) => (
          <div key={`${left}-${top}`} className="absolute" style={{ left, top }}>
            <div className="absolute -left-[5px] top-0 h-px w-[11px] bg-[#a1a1aa]" />
            <div className="absolute -top-[5px] left-0 h-[11px] w-px bg-[#a1a1aa]" />
          </div>
        ))}

        {/* Amber, magenta and pink glow over a white wash. The wash bleeds up and left so it has no visible edge. */}
        <div
          className="absolute overflow-hidden bg-white opacity-60"
          style={{ left: -BLEED, top: -BLEED, width: 1192.8 + BLEED, height: 729.6 + BLEED }}
        >
          <div className="absolute" style={{ left: BLEED, top: BLEED }}>
            <div
              className="absolute left-[-58.05px] top-[34.07px] h-[438.847px] w-[1077.3px]"
              style={FINE_GRID_MASK_STYLE}
            >
              <img
                alt=""
                src={`${BACKDROP_ASSETS}/fine-grid.svg`}
                className="absolute inset-0 block size-full max-w-none"
              />
            </div>
            <img
              alt=""
              src={`${BACKDROP_ASSETS}/glow-amber.svg`}
              className="absolute left-[111.6px] top-[-74.4px] block max-w-none"
            />
            <img
              alt=""
              src={`${BACKDROP_ASSETS}/glow-pink.svg`}
              className="absolute left-[437.4px] top-[-157.8px] block max-w-none"
            />
            <img
              alt=""
              src={`${BACKDROP_ASSETS}/glow-magenta.svg`}
              className="absolute left-[269.4px] top-[-167.4px] block max-w-none"
            />
          </div>
        </div>

        {/* A soft white clearing over the middle of the artboard, so the grid and glow fade towards the copy. */}
        <img
          alt=""
          src={`${BACKDROP_ASSETS}/clearing.svg`}
          className="absolute left-[16px] top-[-109px] block max-w-none"
        />
      </div>
    </div>
  );
}

/** The spinner that holds the form's place while it loads, the same one the organization step shows. */
export function AuthFormLoader({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={cn('min-h-[280px] w-full items-center justify-center', className)}
    >
      <RiLoader4Line className="text-fg-subtle size-5 animate-spin" />
    </div>
  );
}

type AuthSplitLayoutProps = {
  children: ReactNode;
  /** The left panel's content. Defaults to the sign-in and sign-up banner. */
  story?: ReactNode;
  /** The Privacy, Support and Docs links under the form. Pages whose form has its own support link leave them out. */
  showFooterLinks?: boolean;
};

/** The auth pages: the story on the left, the form on the right. */
export function AuthSplitLayout({ children, story, showFooterLinks = true }: AuthSplitLayoutProps) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-[#fafafa] md:flex-row">
      <div className="relative z-10 flex w-full shrink-0 items-center justify-center bg-white md:w-1/2">
        <StoryBackdrop />
        <span className="font-code absolute left-6 z-10 top-6 hidden text-[11px] uppercase leading-none tracking-[0.08em] text-fg-muted md:block">
          Novu / Onboarding
        </span>
        {story ?? (
          <div className="relative w-full max-w-[500px]">
            <AuthSideBanner />
          </div>
        )}
        <PanelEdge />
      </div>

      <div
        className={cn(
          'relative flex flex-1 flex-col items-center justify-center px-4 py-10 md:pl-[58px] md:pr-4',
          showFooterLinks && 'md:pb-16'
        )}
      >
        <div className="flex w-full max-w-[400px] flex-col items-start justify-start gap-3 [&>.cl-rootBox,.cl-cardBox]:w-full!">
          {children}
        </div>
        {showFooterLinks ? (
          <ul className="mt-10 flex items-center justify-center gap-5 md:absolute md:bottom-[18px] md:left-[42px] md:right-0 md:mt-0">
            {FOOTER_LINKS.map((link) => (
              <li key={link.label}>
                <a
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-label-xsmall-plus leading-4 text-fg-muted underline hover:text-fg-subtle"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
