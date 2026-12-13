import { FeatureFlagsKeysEnum } from '@novu/shared';
import { NOVU_AWS_ACCOUNT_ID } from '@/config';
import { useFeatureFlag } from '@/hooks/use-feature-flag';

/**
 * Whether Amazon SES and SNS can be connected with an IAM role in place of an access key. A role trusts Novu's own
 * AWS account, so there has to be one: Community and most self-hosted installs have none and take access keys only.
 */
export function useIsAwsRoleAuthAvailable(): boolean {
  const isEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_AWS_ROLE_AUTH_ENABLED, false);

  return isEnabled && NOVU_AWS_ACCOUNT_ID !== '';
}
