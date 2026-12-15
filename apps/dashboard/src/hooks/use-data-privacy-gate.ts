import { useAuth } from '@clerk/react';
import {
  type DataPrivacySettings,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  PermissionsEnum,
} from '@novu/shared';
import { IS_CLOUD, IS_SELF_HOSTED_CE } from '@/config';
import { useDataPrivacySettings } from '@/hooks/use-data-privacy-settings';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';

export type DataPrivacyGate =
  | { state: 'hidden' }
  | { state: 'upgrade' }
  | { state: 'open'; settings: DataPrivacySettings };

/**
 * Whether this organization gets Data privacy, and its settings once it does. Hidden on Community and with the flag
 * off; the upgrade card on Cloud plans below Enterprise with RBAC on, without asking the API. Otherwise the settings
 * read decides: the API refuses it wherever Data privacy isn't usable, RBAC off included, so a refused read stays
 * hidden, like one still loading.
 */
export function useDataPrivacyGate(): DataPrivacyGate {
  const isFlagOn = useFeatureFlag(FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED, false);
  // The flag alone, not `useIsRbacEnabled`: that one also asks the plan, and the plans the upgrade card is for lack RBAC.
  const isRbacFlagOn = useFeatureFlag(FeatureFlagsKeysEnum.IS_RBAC_ENABLED, false);
  const isAvailable = !IS_SELF_HOSTED_CE && isFlagOn;
  // Only Cloud has plans, and the plan matters only once Data privacy is available.
  const { subscription } = useFetchSubscription({ enabled: isAvailable && IS_CLOUD });
  // Until the plan is known, loading or a failed read, nothing shows: a failed read isn't a plan without Data privacy.
  const isPlanKnown = !IS_CLOUD || subscription !== undefined;
  const isInPlan =
    !IS_CLOUD ||
    (subscription !== undefined &&
      getFeatureForTierAsBoolean(FeatureNameEnum.COMPLIANCE_DATA_PRIVACY_BOOLEAN, subscription.apiServiceLevel));
  const settingsQuery = useDataPrivacySettings({ enabled: isAvailable && isInPlan });

  if (!isAvailable || !isPlanKnown) {
    return { state: 'hidden' };
  }

  // Upgrading wouldn't help with RBAC off, where Data privacy stays off on every plan.
  if (!isInPlan) {
    return isRbacFlagOn ? { state: 'upgrade' } : { state: 'hidden' };
  }

  if (!settingsQuery.data) {
    return { state: 'hidden' };
  }

  return { state: 'open', settings: settingsQuery.data };
}

/**
 * Whether the signed-in member can change Data privacy: Owners and Admins, who hold the org settings write permission.
 * It asks for the member's own permission, not `useHasPermission`, which lets everyone through wherever the dashboard
 * thinks RBAC is off and misses self-hosted Enterprise, where the flag alone turns it on. The gate only opens once the
 * API saw RBAC on, so this is all that decides. `@clerk/react` is Clerk on Cloud and Better Auth on self-hosted
 * Enterprise; both answer from the member's role, as the API does.
 */
export function useCanChangeDataPrivacy(): boolean {
  const { has, isLoaded } = useAuth();

  return isLoaded && has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });
}
