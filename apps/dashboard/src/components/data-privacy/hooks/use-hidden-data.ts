import { useAuth } from '@clerk/react';
import {
  type DataClassEnum,
  EnvironmentTypeEnum,
  type HideMode,
  PermissionsEnum,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { useMemo } from 'react';
import { useEnvironment } from '@/context/environment/hooks';
import { useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';

export type HiddenData = {
  /** Whether Hide applies to the signed-in member here: an Author or Viewer, in Production, with Hide on. */
  isRestricted: boolean;
  /**
   * How Hide treats each data class for the member: `'visible'`, `'all'` or `'sensitive'` (only fields matching the
   * word list). Every class is `'visible'` while the member isn't restricted, so `modes[dataClass] !== 'visible'` asks
   * whether a class is hidden, such as before locking a search filter.
   */
  modes: Record<DataClassEnum, HideMode>;
};

const UNRESTRICTED: HiddenData = {
  isRestricted: false,
  modes: resolveHideModes(resolveDataPrivacySettings(undefined)),
};

/**
 * Whether Hide masks customer data for the signed-in member, for what the dashboard draws around it: locked search
 * filters, read-only forms, hidden avatars. The API decides what is masked; draw each hidden value from the response
 * (`isHiddenValue`, the `redaction` note), never from this alone.
 *
 * Restricted means all of: Data privacy is open to the organization (`useDataPrivacyGate`), the member lacks the org
 * settings read permission (Owners and Admins hold it), the environment is Production, and Hide is on.
 */
export function useHiddenData(): HiddenData {
  const gate = useDataPrivacyGate();
  const canSeeHiddenValues = useCanSeeHiddenValues();
  const { currentEnvironment } = useEnvironment();
  const settings = gate.state === 'open' ? gate.settings : undefined;
  const isRestricted =
    !!settings?.hide.enabled && !canSeeHiddenValues && currentEnvironment?.type === EnvironmentTypeEnum.PROD;

  return useMemo(
    () => (isRestricted && settings ? { isRestricted: true, modes: resolveHideModes(settings) } : UNRESTRICTED),
    [isRestricted, settings]
  );
}

/**
 * Whether the member holds the org settings read permission, which the API reads to decide who sees hidden values. Like
 * `useCanChangeDataPrivacy`, it asks for the member's own permission rather than `useHasPermission`, which lets
 * everyone through wherever the dashboard thinks RBAC is off and misses self-hosted Enterprise. The gate only opens once
 * the API saw RBAC on.
 */
function useCanSeeHiddenValues(): boolean {
  const { has, isLoaded } = useAuth();

  return isLoaded && has({ permission: PermissionsEnum.ORG_SETTINGS_READ });
}
