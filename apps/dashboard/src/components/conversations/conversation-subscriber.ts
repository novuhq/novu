import type { ConversationParticipantDto, ParticipantSubscriberData } from '@/api/conversations';
import { getSubscriberFullName, isSubscriberProfileHidden } from '@/components/subscribers/utils';

/** How a conversation row shows who it's with. */
export type ConversationSubscriberChip =
  /** The first subscriber, by name, or by subscriber ID without one or while Hide hides them. */
  | { type: 'subscriber'; label: string; subscriber?: ParticipantSubscriberData | null }
  /** Several subscribers Hide hid: stacked hidden avatars, no text. */
  | { type: 'hiddenGroup' };

/** Whether Hide hid a subscriber participant's profile: drawn with the hidden avatar, never an image, and no name. */
export function isHiddenSubscriber(subscriber: ParticipantSubscriberData | null | undefined): boolean {
  return !!subscriber && isSubscriberProfileHidden(subscriber);
}

export function getSubscriberChip(
  participants: ConversationParticipantDto[] | undefined
): ConversationSubscriberChip | undefined {
  const subscribers = (participants ?? []).filter((participant) => participant.type === 'subscriber');
  const [first] = subscribers;

  if (!first) {
    return undefined;
  }

  if (subscribers.length > 1 && subscribers.some((participant) => isHiddenSubscriber(participant.subscriber))) {
    return { type: 'hiddenGroup' };
  }

  const details = first.subscriber;

  return {
    type: 'subscriber',
    label: (details && getSubscriberFullName(details)) || (details?.subscriberId ?? first.id),
    subscriber: details,
  };
}
