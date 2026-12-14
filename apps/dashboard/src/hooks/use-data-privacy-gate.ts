import {
  ApiServiceLevelEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  PermissionsEnum,
} from '@novu/shared';
import type { DataPrivacySettingsResponse } from '@/api/organization';
import { IS_CLOUD, IS_SELF_HOSTED_CE } from '@/config';
import { useDataPrivacySettings } from '@/hooks/use-data-privacy-settings';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';
import { useHasPermission } from '@/hooks/use-has-permission';

export type DataPrivacyGate =
  | { state: 'hidden' }
  | { state: 'loading' }
  | { state: 'upgrade'; apiServiceLevel: ApiServiceLevelEnum }
  | { state: 'open'; settings: DataPrivacySettingsResponse };

/**
 * Whether this organization and member get the Data privacy section, and its settings once they do. Hidden on
 * Community, with the flag off and for members without the org settings permission; the upgrade card on Cloud plans
 * below Enterprise. RBAC comes from the settings read, not `useIsRbacEnabled`, which misses self-hosted Enterprise
 * where the flag alone turns RBAC on. A refused read keeps the section hidden.
 */
export function useDataPrivacyGate(): DataPrivacyGate {
  const isFlagOn = useFeatureFlag(FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED, false);
  const has = useHasPermission();
  const { subscription, isLoading: isLoadingSubscription } = useFetchSubscription();

  const isAvailable = !IS_SELF_HOSTED_CE && isFlagOn && has({ permission: PermissionsEnum.ORG_SETTINGS_READ });
  const isLoadingPlan = IS_CLOUD && isLoadingSubscription;
  const apiServiceLevel = subscription?.apiServiceLevel ?? ApiServiceLevelEnum.FREE;
  const isInPlan =
    !IS_CLOUD || getFeatureForTierAsBoolean(FeatureNameEnum.COMPLIANCE_DATA_PRIVACY_BOOLEAN, apiServiceLevel);
  const settingsQuery = useDataPrivacySettings({ enabled: isAvailable && !isLoadingPlan && isInPlan });

  if (!isAvailable) {
    return { state: 'hidden' };
  }

  if (isLoadingPlan) {
    return { state: 'loading' };
  }

  if (!isInPlan) {
    return { state: 'upgrade', apiServiceLevel };
  }

  if (settingsQuery.isLoading) {
    return { state: 'loading' };
  }

  if (!settingsQuery.data?.isRbacEnabled) {
    return { state: 'hidden' };
  }

  return { state: 'open', settings: settingsQuery.data };
}
