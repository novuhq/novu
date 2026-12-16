import { type ISubscriber, isHiddenValue } from '@novu/shared';

/** Whether Hide hid the subscriber's name: either part of it reads `••••••`. */
export function isSubscriberNameHidden(subscriber: Pick<ISubscriber, 'firstName' | 'lastName'>): boolean {
  return isHiddenValue(subscriber.firstName) || isHiddenValue(subscriber.lastName);
}

/** The subscriber as a run row names them: their name, or their subscriber ID without one or while Hide hides it. */
export function getSubscriberDisplay(
  subscriber?: Pick<ISubscriber, '_id' | 'subscriberId' | 'firstName' | 'lastName'>
): string {
  if (!subscriber) return '';

  if (!isSubscriberNameHidden(subscriber) && (subscriber.firstName || subscriber.lastName)) {
    return `${subscriber.firstName || ''} ${subscriber.lastName || ''}`.trim();
  }

  return subscriber.subscriberId || '';
}
