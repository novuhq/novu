import type { ISubscriber } from '@novu/shared';
import { getSubscriberFullName } from '@/components/subscribers/utils';

/** The subscriber as a run row names them: their name, or their subscriber ID without one or while Hide hides it. */
export function getSubscriberDisplay(
  subscriber?: Pick<ISubscriber, '_id' | 'subscriberId' | 'firstName' | 'lastName'>
): string {
  if (!subscriber) return '';

  return getSubscriberFullName(subscriber) || subscriber.subscriberId || '';
}
