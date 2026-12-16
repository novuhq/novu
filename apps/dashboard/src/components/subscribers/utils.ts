import { SubscriberResponseDto } from '@novu/api/models/components';
import {
  AGENT_PLATFORM_PROVISION_SOURCE,
  AGENT_PROVISION_DATA_KEYS,
  ISubscriberResponseDto,
  isHiddenValue,
} from '@novu/shared';

type SubscriberProfile = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  avatar?: string | null;
};

/** The value, or empty when it's unset or Hide replaced it with `••••••`, so it never names a subscriber `••••••`. */
const visibleOrEmpty = (value: string | null | undefined) => (isHiddenValue(value) ? '' : value || '');

/** The first and last name, joined by a space; empty when the subscriber has neither, or Hide hid them. */
export const getSubscriberFullName = (subscriber: Pick<SubscriberProfile, 'firstName' | 'lastName'>) =>
  `${visibleOrEmpty(subscriber.firstName)} ${visibleOrEmpty(subscriber.lastName)}`.trim();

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
 * Whether Hide hid the subscriber's profile from the member: their name, email, phone or avatar reads `••••••`. Where
 * it did, a screen draws a hidden avatar and a chip in place of the name.
 */
export const isSubscriberProfileHidden = (subscriber: SubscriberProfile): boolean =>
  [subscriber.firstName, subscriber.lastName, subscriber.email, subscriber.phone, subscriber.avatar].some(
    isHiddenValue
  );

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
