import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/utils/ui';
import type { GoLivePrompt } from './get-started-prompts';

const ASSETS = '/images/welcome/go-live';

// Every picture is drawn on a 237 by 128 frame and fades out toward the frame's edge.
const FRAME_STYLE: CSSProperties = {
  maskImage: `url("${ASSETS}/mask.svg")`,
  maskSize: '237px 128px',
  maskRepeat: 'no-repeat',
};

const ICON_TILE_STYLE: CSSProperties = {
  backgroundImage: 'linear-gradient(180deg, #ffffff33 0%, #ffffff00 100%), linear-gradient(90deg, #f4f4f5, #f4f4f5)',
};

function Frame({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      aria-hidden
      className={cn('pointer-events-none relative h-[128px] w-[237px] select-none overflow-hidden', className)}
      style={FRAME_STYLE}
    >
      {children}
    </div>
  );
}

type GhostEnvelope = { src: string; rotate: string; left: number; top: number; width: number; height: number };

const GHOST_ENVELOPES: GhostEnvelope[] = [
  { src: 'envelope-ghost-1.svg', rotate: '-12deg', left: 62.73, top: 11.33, width: 111.537, height: 85.349 },
  { src: 'envelope-ghost-2.svg', rotate: '9deg', left: 63.95, top: 17.58, width: 109.094, height: 80.831 },
  { src: 'envelope-ghost-3.svg', rotate: '-6deg', left: 65.32, top: 24.95, width: 106.351, height: 76.091 },
];

function DigestIllustration({ className }: { className?: string }) {
  return (
    <Frame className={className}>
      {GHOST_ENVELOPES.map(({ src, rotate, ...box }) => (
        <div key={src} className="absolute flex items-center justify-center" style={box}>
          <img src={`${ASSETS}/${src}`} alt="" width={100} height={66} className="max-w-none" style={{ rotate }} />
        </div>
      ))}
      <div className="absolute left-[68.5px] top-[37px] h-[66px] w-[100px] rounded-lg border border-[#d4d4d8] bg-white drop-shadow-[0px_2px_3px_#17171a0a]">
        <img
          src={`${ASSETS}/envelope-flap.svg`}
          alt=""
          width={81}
          height={29}
          className="absolute left-[8.5px] top-[10.5px] max-w-none"
        />
        <span className="absolute left-[86.5px] top-[-5px] rounded-full bg-[#dd2450] px-1.5 py-0.5 text-[9px] font-medium leading-3 text-white">
          1
        </span>
      </div>
    </Frame>
  );
}

function SlackIllustration({ className }: { className?: string }) {
  return (
    <Frame className={className}>
      <span
        className="absolute left-[65px] top-[-14px] whitespace-nowrap text-[168px] font-medium leading-[168px] text-transparent"
        style={{ WebkitTextStroke: '1px #e4e4e7' }}
      >
        #
      </span>
      <div className="absolute left-[58px] top-[68px] flex items-center gap-1.5 rounded-[10px] border border-[#e4e4e7] bg-white py-1.5 pl-1.5 pr-2.5 shadow-[0px_2px_6px_0px_#17171a0a]">
        <div className="relative size-5 shrink-0 overflow-hidden rounded-[5px]" style={ICON_TILE_STYLE}>
          <img
            src={`${ASSETS}/slack.svg`}
            alt=""
            width={11.6}
            height={11.6}
            className="absolute left-[4.2px] top-[4.2px] max-w-none"
          />
        </div>
        <p className="whitespace-nowrap text-[11px] font-medium leading-4 text-[#3f3f46]">
          @sam<span className="text-[#71717a]"> mentioned you</span>
        </p>
      </div>
    </Frame>
  );
}

const CHANNEL_ICONS = [
  { src: 'whatsapp.svg', size: 16.24, offset: 5.88 },
  { src: 'slack-channel.svg', size: 16.24, offset: 5.88 },
  { src: 'email.svg', size: 28, offset: 0 },
];

function NovuConnectIllustration({ className }: { className?: string }) {
  return (
    <Frame className={className}>
      <img
        src={`${ASSETS}/reply-ghost.svg`}
        alt=""
        width={84}
        height={40}
        className="absolute left-[127px] top-[10px] max-w-none"
      />
      <div className="absolute left-[31.23px] top-[29.6px] flex h-[82.807px] w-[155.53px] items-center justify-center">
        <div className="relative h-[70px] w-[150px] flex-none -rotate-[5deg]">
          <img
            src={`${ASSETS}/bubble.svg`}
            alt=""
            width={162}
            height={82}
            className="absolute left-[-6px] top-[-4px] max-w-none"
          />
        </div>
      </div>
      <div className="absolute left-[55.45px] top-[46.54px] flex h-[36.958px] w-[106.045px] items-center justify-center">
        <div className="flex flex-none -rotate-[5deg] items-start gap-2.5">
          {CHANNEL_ICONS.map(({ src, size, offset }) => (
            <div key={src} className="relative size-7 shrink-0 overflow-hidden rounded-[7px]" style={ICON_TILE_STYLE}>
              <img
                src={`${ASSETS}/${src}`}
                alt=""
                width={size}
                height={size}
                className="absolute max-w-none"
                style={{ left: offset, top: offset }}
              />
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

/**
 * The picture between a go-live card's text and its button. It takes its own room, so the card grows when the text is
 * long; the margins put it where the design has it, a few pixels under the button's top edge.
 */
export function GoLiveIllustration({ id, className }: { id: GoLivePrompt['id']; className?: string }) {
  if (id === 'digest') {
    return <DigestIllustration className={cn('-mb-[18px] -mt-1 opacity-70', className)} />;
  }

  if (id === 'slack') {
    return <SlackIllustration className={cn('-mb-[18px] -mt-1 opacity-70', className)} />;
  }

  return <NovuConnectIllustration className={cn('-mb-[13px] -mt-[9px] opacity-50', className)} />;
}
