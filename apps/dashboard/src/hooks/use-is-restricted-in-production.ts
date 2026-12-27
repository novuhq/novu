import { EnvironmentTypeEnum, type IEnvironment, MemberRoleEnum } from '@novu/shared';
import { useEnvironment } from '@/context/environment/hooks';
import { useHasPermission } from '@/hooks/use-has-permission';

/**
 * Whether a member can't do what only Owners and Admins do in Production: set a bridge URL, have Novu sign a test
 * request, or change an integration. While roles (RBAC) are off, `useHasPermission` lets every member through. The API
 * decides the same.
 */
export function isRestrictedInProduction(
  has: ReturnType<typeof useHasPermission>,
  environment: IEnvironment | undefined
): boolean {
  return (
    environment?.type !== EnvironmentTypeEnum.DEV &&
    !has({ role: MemberRoleEnum.OWNER }) &&
    !has({ role: MemberRoleEnum.ADMIN })
  );
}

/** `isRestrictedInProduction` for the signed-in member in the current environment. */
export function useIsRestrictedInProduction(): boolean {
  const { currentEnvironment } = useEnvironment();
  const has = useHasPermission();

  return isRestrictedInProduction(has, currentEnvironment);
}
