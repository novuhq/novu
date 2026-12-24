import { EnvironmentTypeEnum, MemberRoleEnum } from '@novu/shared';
import { useEnvironment } from '@/context/environment/hooks';
import { useHasPermission } from '@/hooks/use-has-permission';

/**
 * Whether the signed-in member can set a bridge URL in the current environment: in Production, Owners and Admins only.
 * While roles (RBAC) are off, `useHasPermission` lets every member through. The API decides the same.
 */
export function useCanSetBridgeUrl(): boolean {
  const { currentEnvironment } = useEnvironment();
  const has = useHasPermission();

  return (
    currentEnvironment?.type === EnvironmentTypeEnum.DEV ||
    has({ role: MemberRoleEnum.OWNER }) ||
    has({ role: MemberRoleEnum.ADMIN })
  );
}
