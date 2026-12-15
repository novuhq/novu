import { ApiServiceLevelEnum, FeatureNameEnum, getFeatureForTierAsBoolean } from '@novu/shared';
import { IS_CLOUD, IS_SELF_HOSTED_CE } from '@/config';
import { useCanReadAuditLogs } from '@/hooks/use-can-read-audit-logs';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';

export type AuditLogsGate =
  | { state: 'loading' }
  | { state: 'community' }
  | { state: 'upgrade'; apiServiceLevel: ApiServiceLevelEnum }
  | { state: 'no-access' }
  | { state: 'open' };

/**
 * Whether this organization and member can see the audit log, checked the same way on each of its tabs, so a direct
 * link shows what navigating there would: Community installs and Cloud plans below Enterprise get what audit logs
 * offer, and members other than owners and admins the no-access state.
 */
export function useAuditLogsGate(): AuditLogsGate {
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

  return canRead ? { state: 'open' } : { state: 'no-access' };
}
