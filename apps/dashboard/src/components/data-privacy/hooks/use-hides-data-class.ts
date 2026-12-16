import { useAuth } from '@clerk/react';
import { type DataClassEnum, EnvironmentTypeEnum, PermissionsEnum, resolveHideModes } from '@novu/shared';
import { useEnvironment } from '@/context/environment/hooks';
import { useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';

/**
 * Whether Hide hides a data class from the signed-in member, for what the dashboard draws around it: locked search
 * filters, read-only forms, no Save changes. The API decides what is masked; draw each hidden value from the response
 * (`isHiddenValue`, the `redaction` note), never from this alone.
 *
 * The settings apply when Data privacy is open to the organization (`useDataPrivacyGate`), the member lacks the org
 * settings read permission (Owners and Admins hold it), and the environment is Production. Until the settings load the
 * member reads as unrestricted, so a screen still handles the API refusing a search.
 */
export function useHidesDataClass(dataClass: DataClassEnum): boolean {
  const gate = useDataPrivacyGate();
  const canSeeHiddenValues = useCanSeeHiddenValues();
  const { currentEnvironment } = useEnvironment();

  if (gate.state !== 'open' || canSeeHiddenValues || currentEnvironment?.type !== EnvironmentTypeEnum.PROD) {
    return false;
  }

  return resolveHideModes(gate.settings)[dataClass] !== 'visible';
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
