import type { GetToken } from '@novu/js';
import {
  buildDashboardSubscriberId,
  type DashboardSubscriberIdentity,
  FeatureFlagsKeysEnum,
  IEnvironment,
} from '@novu/shared';
import { useMemo } from 'react';
import { createDashboardInboxToken } from '@/api/environments';
import { useAuth } from '@/context/auth/hooks';
import { useDashboardInboxHashes } from '@/hooks/use-dashboard-inbox-hashes';
import { useFeatureFlag, useLaunchDarklyIdentified } from '@/hooks/use-feature-flag';

type InboxSubscriber = { subscriberId: string; firstName: string; lastName: string; email: string; avatar?: string };

type SignInMode = 'token' | 'hash';

/** `mode` is known once the flag settles, before the hashes load, so callers can start mode-specific requests early. */
export type DashboardInboxIdentityState =
  | { status: 'loading'; mode?: SignInMode }
  | {
      status: 'ready';
      mode: 'token';
      subscriberId: string;
      providerProps: { getToken: GetToken };
      remountKey: string;
    }
  | {
      status: 'ready';
      mode: 'hash';
      subscriberId: string;
      providerProps: { subscriber: InboxSubscriber; subscriberHash: string | undefined };
      remountKey: string;
    };

export function useDashboardInboxIdentity(
  environment: IEnvironment | undefined,
  { identity = 'user' }: { identity?: DashboardSubscriberIdentity } = {}
): DashboardInboxIdentityState {
  const { currentUser } = useAuth();
  const isFlagSettled = useLaunchDarklyIdentified();
  const isTokenMode = useFeatureFlag(FeatureFlagsKeysEnum.IS_SUBSCRIBER_TOKENS_ENABLED, false);
  const hashes = useDashboardInboxHashes(environment, { enabled: !isTokenMode });
  const subscriberHash = identity === 'webChatTester' ? hashes.webChatSubscriberHash : hashes.subscriberHash;

  const userId = currentUser?._id;
  const firstName = currentUser?.firstName ?? '';
  const lastName = currentUser?.lastName ?? '';
  const email = currentUser?.email ?? '';
  const avatar = currentUser?.profilePicture ?? undefined;

  return useMemo((): DashboardInboxIdentityState => {
    if (!environment || !userId || !isFlagSettled) {
      return { status: 'loading' };
    }

    const subscriberId = buildDashboardSubscriberId({ userId, identity });
    const remountKey = `${environment._id}:${subscriberId}`;

    if (isTokenMode) {
      return {
        status: 'ready',
        mode: 'token',
        subscriberId,
        providerProps: { getToken: () => createDashboardInboxToken({ environment, identity }) },
        remountKey: `${remountKey}:token`,
      };
    }

    if (!hashes.isSettled) {
      return { status: 'loading', mode: 'hash' };
    }

    return {
      status: 'ready',
      mode: 'hash',
      subscriberId,
      providerProps: { subscriber: { subscriberId, firstName, lastName, email, avatar }, subscriberHash },
      remountKey: `${remountKey}:hash`,
    };
  }, [
    environment,
    identity,
    userId,
    firstName,
    lastName,
    email,
    avatar,
    isFlagSettled,
    isTokenMode,
    hashes.isSettled,
    subscriberHash,
  ]);
}
