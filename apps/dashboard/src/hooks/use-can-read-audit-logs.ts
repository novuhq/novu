import { useAuth } from '@clerk/react';
import { MemberRoleEnum } from '@novu/shared';

/**
 * Whether the signed-in member can open the audit log and its webhooks: owners and admins only. It checks the role,
 * not a permission, because a viewer holds `org:settings:read` and permissions all pass while roles (RBAC) are off.
 * The API checks the same.
 */
export function useCanReadAuditLogs(): { canRead: boolean; isLoaded: boolean } {
  const { has, isLoaded } = useAuth();
  const canRead = isLoaded && Boolean(has?.({ role: MemberRoleEnum.OWNER }) || has?.({ role: MemberRoleEnum.ADMIN }));

  return { canRead, isLoaded };
}
