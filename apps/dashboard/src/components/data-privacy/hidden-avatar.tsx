import type { ReactNode } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/primitives/avatar';
import { cn } from '@/utils/ui';
import { isSubscriberProfileHidden, type SubscriberProfile } from './hidden-subscriber';

/** The sizes the designs draw: chips 16, rows and cards 32, the subscribers list 40, the subscriber drawer 60. */
export type HiddenAvatarSize = 16 | 32 | 40 | 60;

const SIZE_CLASS_NAMES: Record<HiddenAvatarSize, string> = {
  16: 'size-4',
  32: 'size-8',
  40: 'size-10',
  60: 'size-[60px]',
};

// A head and shoulders in dithered pixels on a 32 grid, from the Figma placeholder (Hidden avatar, 4157:3857).
const DITHER_PATH =
  'M13 7h1v1h-1zM15 7h1v1h-1zM17 7h1v1h-1zM11 8h8v1h-8zM20 8h1v1h-1zM11 9h7v1h-7zM19 9h1v1h-1zM10 10h11v1h-11z' +
  'M11 11h1v1h-1zM13 11h3v1h-3zM17 11h1v1h-1zM19 11h1v1h-1zM10 12h9v1h-9zM20 12h1v1h-1zM11 13h1v1h-1zM13 13h1v1h-1z' +
  'M15 13h1v1h-1zM17 13h1v1h-1zM19 13h1v1h-1zM21 13h1v1h-1zM10 14h3v1h-3zM14 14h3v1h-3zM18 14h1v1h-1zM20 14h1v1h-1z' +
  'M11 15h1v1h-1zM13 15h1v1h-1zM15 15h1v1h-1zM17 15h1v1h-1zM19 15h1v1h-1zM12 16h3v1h-3zM16 16h1v1h-1zM18 16h1v1h-1z' +
  'M20 16h1v1h-1zM11 17h1v1h-1zM13 17h1v1h-1zM15 17h1v1h-1zM17 17h1v1h-1zM14 18h1v1h-1zM16 18h1v1h-1zM18 18h1v1h-1z' +
  'M11 22h10v1h-10zM9 23h1v1h-1zM11 23h1v1h-1zM13 23h1v1h-1zM15 23h1v1h-1zM17 23h1v1h-1zM19 23h1v1h-1zM21 23h1v1h-1z' +
  'M8 24h16v1h-16zM7 25h1v1h-1zM9 25h1v1h-1zM11 25h1v1h-1zM13 25h1v1h-1zM15 25h1v1h-1zM17 25h1v1h-1zM19 25h1v1h-1z' +
  'M21 25h1v1h-1zM23 25h1v1h-1zM6 26h1v1h-1zM8 26h1v1h-1zM10 26h1v1h-1zM12 26h1v1h-1zM14 26h1v1h-1zM16 26h1v1h-1z' +
  'M18 26h1v1h-1zM20 26h1v1h-1zM22 26h1v1h-1zM24 26h1v1h-1zM7 27h1v1h-1zM9 27h1v1h-1zM11 27h1v1h-1zM13 27h1v1h-1z' +
  'M15 27h1v1h-1zM17 27h1v1h-1zM19 27h1v1h-1zM21 27h1v1h-1zM23 27h1v1h-1zM25 27h1v1h-1zM8 28h1v1h-1zM10 28h1v1h-1z' +
  'M12 28h1v1h-1zM14 28h1v1h-1zM16 28h1v1h-1zM18 28h1v1h-1zM20 28h1v1h-1zM22 28h1v1h-1zM24 28h1v1h-1zM9 29h1v1h-1z' +
  'M13 29h1v1h-1zM17 29h1v1h-1zM21 29h1v1h-1zM10 30h1v1h-1zM12 30h1v1h-1zM14 30h1v1h-1zM16 30h1v1h-1zM18 30h1v1h-1z' +
  'M20 30h1v1h-1z';

type HiddenAvatarProps = {
  size?: HiddenAvatarSize;
  className?: string;
};

/**
 * A subscriber's avatar while Hide hides it. Draw it wherever a hidden subscriber's avatar would be: the API sends
 * `••••••` in place of the avatar URL, which must never reach an `<img src>`.
 */
export function HiddenAvatar({ size = 32, className }: HiddenAvatarProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden
      className={cn('shrink-0 rounded-full', SIZE_CLASS_NAMES[size], className)}
    >
      <circle cx="16" cy="16" r="15.5" className="fill-bg-weak stroke-stroke-weak" />
      <path d={DITHER_PATH} className="fill-faded-base" opacity={0.6} />
    </svg>
  );
}

/** Several hidden participants, such as a conversation's subscribers: two hidden avatars overlapping by 4px. */
export function HiddenAvatarStack({ size = 16, className }: HiddenAvatarProps) {
  return (
    <span className={cn('flex shrink-0 -space-x-1', className)}>
      <HiddenAvatar size={size} />
      <HiddenAvatar size={size} />
    </span>
  );
}

type SubscriberAvatarProps = {
  subscriber: SubscriberProfile | null | undefined;
  size: HiddenAvatarSize;
  /** What the avatar shows without an image, such as the subscriber's initials. */
  fallback: ReactNode;
  className?: string;
};

/**
 * A subscriber's avatar: their image, or the fallback without one. While Hide hides their profile it is the hidden
 * avatar, so a hidden URL never reaches an image.
 */
export function SubscriberAvatar({ subscriber, size, fallback, className }: SubscriberAvatarProps) {
  if (isSubscriberProfileHidden(subscriber)) {
    return <HiddenAvatar size={size} className={className} />;
  }

  return (
    <Avatar className={cn(SIZE_CLASS_NAMES[size], className)}>
      <AvatarImage src={subscriber?.avatar || undefined} />
      <AvatarFallback>{fallback}</AvatarFallback>
    </Avatar>
  );
}
