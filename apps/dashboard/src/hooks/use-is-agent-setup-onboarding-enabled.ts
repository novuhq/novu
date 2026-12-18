import { FeatureFlagsKeysEnum } from '@novu/shared';
import { IS_CLOUD } from '@/config';
import { useFeatureFlag } from '@/hooks/use-feature-flag';

/** The agent setup onboarding is for Novu Cloud only: self-hosted keeps today's onboarding whatever the flag says. */
export function useIsAgentSetupOnboardingEnabled(): boolean {
  const isEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_AGENT_SETUP_ONBOARDING_ENABLED, false);

  return isEnabled && IS_CLOUD;
}
