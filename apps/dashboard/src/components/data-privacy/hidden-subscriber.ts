import { isHiddenValue } from '@novu/shared';

/** The profile fields Hide may mask on a subscriber, a run's subscriber or a conversation participant. */
export type SubscriberProfile = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  avatar?: string | null;
};

/**
 * Whether Hide hid the subscriber's profile from the member: their name, email, phone or avatar reads `••••••`. Where
 * it did, a screen draws a hidden avatar, never an image, and a chip in place of the name. False without a subscriber.
 */
export function isSubscriberProfileHidden(subscriber: SubscriberProfile | null | undefined): boolean {
  return (
    !!subscriber &&
    [subscriber.firstName, subscriber.lastName, subscriber.email, subscriber.phone, subscriber.avatar].some(
      isHiddenValue
    )
  );
}
