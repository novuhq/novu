import { isHiddenValue } from '@novu/shared';
import type { ConversationParticipantDto, ParticipantSubscriberData } from '@/api/conversations';

/** How a conversation row shows who it's with. */
export type ConversationSubscriberChip =
  /** The first subscriber, by name (or ID) and avatar. */
  | { type: 'subscriber'; label: string; avatar?: string }
  /** A subscriber Hide hid: the hidden avatar and the subscriber ID, which stays. */
  | { type: 'hidden'; subscriberId: string }
  /** Several subscribers Hide hid: stacked hidden avatars, no text. */
  | { type: 'hiddenGroup' };

/** Whether Hide hid a subscriber participant: their names or avatar read `••••••`, so the avatar is never an image. */
export function isHiddenParticipant(subscriber: ParticipantSubscriberData | null | undefined): boolean {
  return (
    !!subscriber &&
    (isHiddenValue(subscriber.firstName) || isHiddenValue(subscriber.lastName) || isHiddenValue(subscriber.avatar))
  );
}

export function getSubscriberChip(
  participants: ConversationParticipantDto[] | undefined
): ConversationSubscriberChip | undefined {
  const subscribers = (participants ?? []).filter((participant) => participant.type === 'subscriber');
  const [first] = subscribers;

  if (!first) {
    return undefined;
  }

  if (subscribers.some((participant) => isHiddenParticipant(participant.subscriber))) {
    return subscribers.length > 1
      ? { type: 'hiddenGroup' }
      : { type: 'hidden', subscriberId: first.subscriber?.subscriberId ?? first.id };
  }

  const details = first.subscriber;
  const name = [details?.firstName, details?.lastName].filter(Boolean).join(' ');

  return { type: 'subscriber', label: name || (details?.subscriberId ?? first.id), avatar: details?.avatar };
}
