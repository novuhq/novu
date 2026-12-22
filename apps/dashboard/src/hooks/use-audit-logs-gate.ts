import { ApiServiceLevelEnum, FeatureNameEnum, getFeatureForTierAsBoolean } from '@novu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { IS_CLOUD, IS_SELF_HOSTED_CE } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { useCanReadAuditLogs } from '@/hooks/use-can-read-audit-logs';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';
import { QueryKeys } from '@/utils/query-keys';

export type AuditLogsGate =
  | { state: 'loading' }
  | { state: 'community' }
  /** No plan while the plan is read again, after the API refused one of the tab's reads for it. */
  | { state: 'upgrade'; apiServiceLevel?: ApiServiceLevelEnum }
  | { state: 'no-access' }
  | { state: 'open' };

/**
 * Whether this organization and member can see the audit log, checked the same way on each of its tabs, so a direct
 * link shows what navigating there would: Community installs and Cloud plans below Enterprise get what audit logs
 * offer, and members other than owners and admins the no-access state. A tab whose read the API refused for the plan
 * (`isRefusedByPlan`) shows what audit logs offer too, as a reload would, even while the plan read here is older.
 */
export function useAuditLogsGate({ isRefusedByPlan = false }: { isRefusedByPlan?: boolean } = {}): AuditLogsGate {
  const { subscription, isLoading: isLoadingSubscription } = useFetchSubscription();
  const { canRead, isLoaded: isRoleLoaded } = useCanReadAuditLogs();

  if (IS_SELF_HOSTED_CE) {
    return { state: 'community' };
  }

  if ((IS_CLOUD && isLoadingSubscription) || !isRoleLoaded) {
    return { state: 'loading' };
  }

  const apiServiceLevel = subscription?.apiServiceLevel ?? ApiServiceLevelEnum.FREE;

  if (IS_CLOUD && !getFeatureForTierAsBoolean(FeatureNameEnum.ACCOUNT_AUDIT_LOGS_BOOLEAN, apiServiceLevel)) {
    return { state: 'upgrade', apiServiceLevel };
  }

  if (isRefusedByPlan) {
    return { state: 'upgrade' };
  }

  return canRead ? { state: 'open' } : { state: 'no-access' };
}

/**
 * For a tab open while the organization's plan changes. When the API refuses one of the tab's reads for the plan (402),
 * `refuse()` reads the plan again, so the gate names the plan the organization is on now, and holds the tab on what
 * audit logs offer until a reload. The refusal belongs to the organization it came from: after a switch to another
 * organization, whose plan may include audit logs, the tab follows that organization's plan.
 */
export function useAuditLogsPlanRefusal() {
  const queryClient = useQueryClient();
  const { currentOrganization } = useAuth();
  const organizationId = currentOrganization?._id ?? null;
  // The organization whose read was refused; undefined while none was.
  const [refusedOrganizationId, setRefusedOrganizationId] = useState<string | null | undefined>(undefined);

  const refuse = useCallback(() => {
    setRefusedOrganizationId(organizationId);
    void queryClient.invalidateQueries({ queryKey: [QueryKeys.billingSubscription] });
  }, [queryClient, organizationId]);

  return { isRefused: refusedOrganizationId === organizationId, refuse };
}
