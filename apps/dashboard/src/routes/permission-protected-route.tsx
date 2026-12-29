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
import { useFeatureFlag, useLaunchDarklyIdentified } from '@/hooks/use-feature-flag';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';
import { useHasPermission } from '@/hooks/use-has-permission';
import { AccessDeniedPage } from '@/pages';

type HasAccessCheck = (params: { permission: PermissionsEnum } | { role: MemberRoleEnum }) => boolean;

interface PermissionProtectedRouteProps {
  children: ReactNode;
  permission?: PermissionsEnum;
  condition?: (has: HasAccessCheck) => boolean;
  isDrawerRoute?: boolean;
  pageTitle?: string;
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
  pageTitle,
}: PermissionProtectedRouteProps) {
  const has = useHasPermission();
  const { has: sessionHas } = useAuth();
  const { subscription, isLoading: isSubscriptionLoading } = useFetchSubscription();
  const location = useLocation();
  const navigate = useNavigate();
  const isRbacFlagEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_RBAC_ENABLED);
  const areFlagsLoaded = useLaunchDarklyIdentified();

  const isRbacFeatureEnabled =
    getFeatureForTierAsBoolean(
      FeatureNameEnum.ACCOUNT_ROLE_BASED_ACCESS_CONTROL_BOOLEAN,
      subscription?.apiServiceLevel ?? ApiServiceLevelEnum.FREE
    ) && isRbacFlagEnabled;

  const parentUrl = isDrawerRoute ? location.pathname.substring(0, location.pathname.lastIndexOf('/')) : '';

  const hasAccess = useMemo(() => meetsRequirement(has, permission, condition), [has, permission, condition]);

  // The organization's flags and plan decide whether roles apply. Until both load, hold the page only for a member
  // whose role lacks the permission; otherwise the page calls the API and shows its raw permission error.
  const isAccessPending =
    (!areFlagsLoaded || (isRbacFlagEnabled && isSubscriptionLoading)) &&
    !meetsRequirement(sessionHas as HasAccessCheck, permission, condition);

  useEffect(() => {
    if (!hasAccess && isDrawerRoute) {
      showErrorToast("You don't have permission to access this resource", 'Unauthorized');
      navigate(parentUrl);
    }
  }, [hasAccess, isDrawerRoute, navigate, parentUrl]);

  const headerStartItems = <h1 className="text-foreground-950">{pageTitle}</h1>;

  if (isAccessPending) {
    return isDrawerRoute ? null : <DashboardLayout headerStartItems={headerStartItems}>{null}</DashboardLayout>;
  }

  if (!isRbacFeatureEnabled) {
    return children;
  }

  if (!hasAccess && !isDrawerRoute) {
    return (
      <>
        <PageMeta title={pageTitle} />
        <DashboardLayout headerStartItems={headerStartItems}>
          <AccessDeniedPage />
        </DashboardLayout>
      </>
    );
  }

  return <>{children}</>;
}
