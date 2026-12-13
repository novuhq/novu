import {
  ChatProviderIdEnum,
  CredentialsKeyEnum,
  EmailProviderIdEnum,
  FeatureFlagsKeysEnum,
  getUnusedAwsAuthCredentialKeys,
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
import { useIsAwsRoleAuthAvailable } from './use-is-aws-role-auth-available';

/**
 * SES and SNS show the fields of the chosen authentication method. The choice itself shows where an IAM role can be
 * set up, and on an integration that already uses one, so it can still be read and moved back to an access key.
 */
function getHiddenAwsAuthKeys(authMethod: string | undefined, isRoleAuthAvailable: boolean): CredentialsKeyEnum[] {
  const unused = getUnusedAwsAuthCredentialKeys(authMethod);

  return isRoleAuthAvailable || authMethod === 'iamRole' ? unused : [...unused, CredentialsKeyEnum.AuthMethod];
}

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
  const isAwsRoleAuthAvailable = useIsAwsRoleAuthAvailable();
  const showsLegacySlackHmac = mode === 'update' && integration?.credentials?.hmac === true;

  return useMemo(() => {
    const credentials =
      provider.id === ChatProviderIdEnum.Slack && !showsLegacySlackHmac ? slackConfig : provider.credentials;
    const hiddenKeys = new Set<string>([
      ...(provider.id === SmsProviderIdEnum.Twilio ? getUnusedTwilioAuthCredentialKeys(authMethod) : []),
      ...(provider.id === EmailProviderIdEnum.SES || provider.id === SmsProviderIdEnum.SNS
        ? getHiddenAwsAuthKeys(authMethod, isAwsRoleAuthAvailable)
        : []),
      ...(requiresSubscriberTokens ? [CredentialsKeyEnum.Hmac] : []),
      ...(isAgentOnboarding ? [CredentialsKeyEnum.RedirectUrl] : []),
    ]);

    return credentials.filter((credential) => credential.hidden !== true && !hiddenKeys.has(credential.key));
  }, [
    provider.id,
    provider.credentials,
    showsLegacySlackHmac,
    authMethod,
    isAwsRoleAuthAvailable,
    requiresSubscriberTokens,
    isAgentOnboarding,
  ]);
}
