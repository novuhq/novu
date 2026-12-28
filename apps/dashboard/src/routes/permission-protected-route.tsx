import { useAuth } from '@clerk/react';
import {
  ApiServiceLevelEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  MemberRoleEnum,
  PermissionsEnum,
} from '@novu/shared';
import { ReactNode, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DashboardLayout } from '@/components/dashboard-layout';
import { PageMeta } from '@/components/page-meta';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';
import { useHasPermission } from '@/hooks/use-has-permission';
import { AccessDeniedPage } from '@/pages';

type HasAccessCheck = (params: { permission: PermissionsEnum } | { role: MemberRoleEnum }) => boolean;

interface PermissionProtectedRouteProps {
  children: ReactNode;
  permission?: PermissionsEnum;
  condition?: (has: HasAccessCheck) => boolean;
  isDrawerRoute?: boolean;
}

function meetsRequirement(
  has: HasAccessCheck,
  permission: PermissionProtectedRouteProps['permission'],
  condition: PermissionProtectedRouteProps['condition']
): boolean {
  return (!permission || has({ permission })) && (!condition || condition(has));
}

export function PermissionProtectedRoute({
  children,
  permission,
  condition,
  isDrawerRoute,
}: PermissionProtectedRouteProps) {
  const has = useHasPermission();
  const { has: sessionHas } = useAuth();
  const { subscription, isLoading: isSubscriptionLoading } = useFetchSubscription();
  const location = useLocation();
  const navigate = useNavigate();
  const isRbacFlagEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_RBAC_ENABLED);

  const isRbacFeatureEnabled =
    getFeatureForTierAsBoolean(
      FeatureNameEnum.ACCOUNT_ROLE_BASED_ACCESS_CONTROL_BOOLEAN,
      subscription?.apiServiceLevel ?? ApiServiceLevelEnum.FREE
    ) && isRbacFlagEnabled;

  const parentUrl = isDrawerRoute ? location.pathname.substring(0, location.pathname.lastIndexOf('/')) : '';

  const hasAccess = useMemo(() => meetsRequirement(has, permission, condition), [has, permission, condition]);

  // The plan decides whether roles apply. Until it loads, hold the page only for a member whose role lacks the
  // permission; otherwise the page calls the API and shows its raw permission error.
  const isAccessPending =
    isRbacFlagEnabled &&
    isSubscriptionLoading &&
    !meetsRequirement(sessionHas as HasAccessCheck, permission, condition);

  useEffect(() => {
    if (!hasAccess && isDrawerRoute) {
      showErrorToast("You don't have permission to access this resource", 'Unauthorized');
      navigate(parentUrl);
    }
  }, [hasAccess, isDrawerRoute, navigate, parentUrl]);

  if (isAccessPending) {
    return isDrawerRoute ? null : <DashboardLayout>{null}</DashboardLayout>;
  }

  if (!isRbacFeatureEnabled) {
    return children;
  }

  if (!hasAccess && !isDrawerRoute) {
    return (
      <>
        <PageMeta title="Unauthorized" />
        <DashboardLayout headerStartItems={<h1 className="text-foreground-950">Unauthorized</h1>}>
          <AccessDeniedPage />
        </DashboardLayout>
      </>
    );
  }

  return <>{children}</>;
}
