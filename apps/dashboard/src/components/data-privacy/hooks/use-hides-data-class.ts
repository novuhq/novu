import { useAuth } from '@clerk/react';
import { type DataClassEnum, EnvironmentTypeEnum, MemberRoleEnum, resolveHideModes } from '@novu/shared';
import { useEnvironment } from '@/context/environment/hooks';
import { useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';

/**
 * Whether Hide hides a data class from the signed-in member, for what the dashboard draws around it: locked search
 * filters, read-only forms, no Save changes. The API decides what is masked; draw each hidden value from the response
 * (`isHiddenValue`, the `redaction` note), never from this alone.
 *
 * The settings apply when Data privacy is open to the organization (`useDataPrivacyGate`), the member is neither an
 * Owner nor an Admin, and the environment is Production. Until the settings load the member reads as unrestricted, so a
 * screen still handles the API refusing a search.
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
 * Whether the member is an Owner or an Admin, the roles the API shows hidden values to. Like `useCanReadAuditLogs`, it
 * checks the role, not a permission: on Cloud Authors and Viewers hold `org:settings:read` too. The gate only opens
 * once the API saw RBAC on.
 */
function useCanSeeHiddenValues(): boolean {
  const { has, isLoaded } = useAuth();

  return isLoaded && Boolean(has({ role: MemberRoleEnum.OWNER }) || has({ role: MemberRoleEnum.ADMIN }));
}
