import {
  ChatProviderIdEnum,
  CredentialsKeyEnum,
  FeatureFlagsKeysEnum,
  getUnusedTwilioAuthCredentialKeys,
  IIntegration,
  IProviderConfig,
  isSubscriberTokensRequired,
  SmsProviderIdEnum,
  slackConfig,
} from '@novu/shared';
import { useMemo } from 'react';
import { useEnvironment } from '@/context/environment/hooks';
import { useFeatureFlag } from '@/hooks/use-feature-flag';

/**
 * The credential fields the integration form renders. Hidden fields keep their stored values: the form still holds
 * and saves them, so a switch that comes back shows what was saved.
 */
export function useVisibleProviderCredentials({
  provider,
  integration,
  mode,
  environmentId,
  authMethod,
  isAgentOnboarding,
}: {
  provider: IProviderConfig;
  integration?: IIntegration;
  mode: 'create' | 'update';
  environmentId: string | undefined;
  authMethod: string | undefined;
  isAgentOnboarding: boolean;
}) {
  const { environments } = useEnvironment();
  const isSubscriberTokensEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_SUBSCRIBER_TOKENS_ENABLED, false);
  const requiresSubscriberTokens =
    isSubscriberTokensEnabled &&
    isSubscriberTokensRequired(environments?.find((environment) => environment._id === environmentId));
  const showsLegacySlackHmac = mode === 'update' && integration?.credentials?.hmac === true;

  return useMemo(() => {
    const credentials =
      provider.id === ChatProviderIdEnum.Slack && !showsLegacySlackHmac ? slackConfig : provider.credentials;
    const hiddenKeys = new Set<string>([
      ...(provider.id === SmsProviderIdEnum.Twilio ? getUnusedTwilioAuthCredentialKeys(authMethod) : []),
      ...(requiresSubscriberTokens ? [CredentialsKeyEnum.Hmac] : []),
      ...(isAgentOnboarding ? [CredentialsKeyEnum.RedirectUrl] : []),
    ]);

    return credentials.filter((credential) => credential.hidden !== true && !hiddenKeys.has(credential.key));
  }, [
    provider.id,
    provider.credentials,
    showsLegacySlackHmac,
    authMethod,
    requiresSubscriberTokens,
    isAgentOnboarding,
  ]);
}
