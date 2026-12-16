import {
  ChannelTypeEnum,
  EnvironmentTypeEnum,
  FeatureFlagsKeysEnum,
  IEnvironment,
  isAgentInboxProvider,
} from '@novu/shared';
import { useEnvironment } from '@/context/environment/hooks';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { type InboxAuth, inboxAuthOf } from '@/utils/subscriber-token-setup';

export function useInboxAuth(environment: IEnvironment | undefined, savedHmac?: boolean): InboxAuth {
  const isSubscriberTokensEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_SUBSCRIBER_TOKENS_ENABLED, false);

  return inboxAuthOf({
    isSubscriberTokensEnabled,
    requiresHash: savedHmac ?? environment?.type === EnvironmentTypeEnum.PROD,
  });
}

/**
 * How a Connect button guide signs the user in, for the environment with this application identifier: the Inbox's
 * saved HMAC setting, or, without one, whether it's a live environment (new ones turn HMAC on).
 */
export function useConnectButtonAuth(applicationIdentifier: string | undefined): InboxAuth {
  const { environments } = useEnvironment();
  const { integrations } = useFetchIntegrations();
  const environment = environments?.find((env) => env.identifier === applicationIdentifier);
  const inbox = integrations?.find(
    (item) =>
      item._environmentId === environment?._id &&
      item.channel === ChannelTypeEnum.IN_APP &&
      !isAgentInboxProvider(item.providerId)
  );
  const savedHmac = inbox?.credentials?.hmac;

  return useInboxAuth(environment, typeof savedHmac === 'boolean' ? savedHmac : undefined);
}
