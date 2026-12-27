import { EnvironmentTypeEnum, MemberRoleEnum } from '@novu/shared';
import { useEnvironment } from '@/context/environment/hooks';
import { useHasPermission } from '@/hooks/use-has-permission';

/**
 * Whether the signed-in member can't do what only Owners and Admins do in Production: set a bridge URL, or have Novu
 * sign a test request. While roles (RBAC) are off, `useHasPermission` lets every member through. The API decides the
 * same.
 */
export function useIsRestrictedInProduction(): boolean {
  const { currentEnvironment } = useEnvironment();
  const has = useHasPermission();

  return (
    currentEnvironment?.type !== EnvironmentTypeEnum.DEV &&
    !has({ role: MemberRoleEnum.OWNER }) &&
    !has({ role: MemberRoleEnum.ADMIN })
  );
}
