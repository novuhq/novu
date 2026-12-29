import type { ParticipantSubscriberData } from '@/api/conversations';
import { HiddenAvatar } from '@/components/data-privacy/hidden-avatar';
import { isSubscriberProfileHidden } from '@/components/data-privacy/hidden-subscriber';
import { cn } from '@/utils/ui';
import { SubscriberFallbackAvatar } from './subscriber-fallback-avatar';

const SIZE_CLASS_NAMES = { 16: 'size-4', 32: 'size-8' } as const;

type ParticipantAvatarProps = {
  subscriber: ParticipantSubscriberData | null | undefined;
  size: keyof typeof SIZE_CLASS_NAMES;
};

/** A subscriber participant's avatar; the hidden avatar while Hide hides them, so a hidden URL never reaches an image. */
export function ParticipantAvatar({ subscriber, size }: ParticipantAvatarProps) {
  if (isSubscriberProfileHidden(subscriber)) {
    return <HiddenAvatar size={size} />;
  }

  if (subscriber?.avatar) {
    return (
      <img
        src={subscriber.avatar}
        alt=""
        className={cn(SIZE_CLASS_NAMES[size], 'shrink-0 rounded-full object-cover')}
      />
    );
  }

  return <SubscriberFallbackAvatar className={SIZE_CLASS_NAMES[size]} />;
}
