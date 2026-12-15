import { EnvironmentTypeEnum, FeatureFlagsKeysEnum, IEnvironment } from '@novu/shared';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { type InboxAuth, inboxAuthOf } from '@/utils/subscriber-token-setup';

export function useInboxAuth(environment: IEnvironment | undefined, savedHmac?: boolean): InboxAuth {
  const isSubscriberTokensEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_SUBSCRIBER_TOKENS_ENABLED, false);

  return inboxAuthOf({
    isSubscriberTokensEnabled,
    requiresHash: savedHmac ?? environment?.type === EnvironmentTypeEnum.PROD,
  });
}
