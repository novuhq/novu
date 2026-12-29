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

export function useSavedInboxHmac(environmentId: string | undefined): boolean | undefined {
  const { integrations } = useFetchIntegrations();
  const inbox = integrations?.find(
    (item) =>
      item._environmentId === environmentId &&
      item.channel === ChannelTypeEnum.IN_APP &&
      !isAgentInboxProvider(item.providerId)
  );
  const savedHmac = inbox?.credentials?.hmac;

  return typeof savedHmac === 'boolean' ? savedHmac : undefined;
}

export function useConnectButtonAuth(applicationIdentifier: string | undefined): InboxAuth {
  const { environments } = useEnvironment();
  const environment = environments?.find((env) => env.identifier === applicationIdentifier);

  return useInboxAuth(environment, useSavedInboxHmac(environment?._id));
}
