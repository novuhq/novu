import { SubscriberResponseDto } from '@novu/api/models/components';
import {
  AGENT_PLATFORM_PROVISION_SOURCE,
  AGENT_PROVISION_DATA_KEYS,
  ISubscriberResponseDto,
  isHiddenValue,
} from '@novu/shared';
import type { SubscriberProfile } from '@/components/data-privacy/hidden-subscriber';

/** The value, or empty when it's unset or Hide replaced it with `••••••`, so it never names a subscriber `••••••`. */
const visibleOrEmpty = (value: string | null | undefined) => (isHiddenValue(value) ? '' : value || '');

/** The first and last name, joined by a space; empty when the subscriber has neither, or Hide hid them. */
export const getSubscriberFullName = (subscriber: Pick<SubscriberProfile, 'firstName' | 'lastName'>) =>
  `${visibleOrEmpty(subscriber.firstName)} ${visibleOrEmpty(subscriber.lastName)}`.trim();

/** The subscriber as a run row names them: their name, or their subscriber ID without one or while Hide hides it. */
export const getSubscriberNameOrId = (
  subscriber: (Pick<SubscriberProfile, 'firstName' | 'lastName'> & { subscriberId?: string }) | undefined
) => (subscriber ? getSubscriberFullName(subscriber) || subscriber.subscriberId || '' : '');

/** The full name, else the email, else the phone, else the subscriberId, skipping any value Hide hid. */
export const getSubscriberTitle = (subscriber: ISubscriberResponseDto | SubscriberResponseDto) => {
  return (
    getSubscriberFullName(subscriber) ||
    visibleOrEmpty(subscriber.email) ||
    visibleOrEmpty(subscriber.phone) ||
    subscriber.subscriberId
  );
};

/**
 * The subscribers filter without the searches Hide refuses (name, email, phone), for a member whose subscriber details
 * it hides. A value already in the URL stays out of the query too.
 */
export const withoutHiddenSearch = <T extends { email?: string; phone?: string; name?: string }>(filter: T): T => ({
  ...filter,
  email: '',
  phone: '',
  name: '',
});

/**
 * True when the subscriber was auto-created from an inbound agent message rather
 * than by the customer's API/dashboard (identified by the agent-platform
 * provenance marker on `Subscriber.data`). Drives the "Auto-created" badge so
 * these rows are recognizable (and their eventual disappearance after adoption
 * is not surprising).
 */
export const isAgentAutoProvisionedSubscriber = (subscriber: { data?: Record<string, unknown> | null }): boolean => {
  return subscriber.data?.[AGENT_PROVISION_DATA_KEYS.source] === AGENT_PLATFORM_PROVISION_SOURCE;
};
