import { PermissionsEnum } from '@novu/shared';
import { useCallback } from 'react';
import { useEnvironment } from '@/context/environment/hooks';
import { useHasPermission } from '@/hooks/use-has-permission';
import { isRestrictedInProduction } from '@/hooks/use-is-restricted-in-production';

/**
 * Whether the signed-in member can add or change integrations in an environment, the current one by default. In
 * Production that takes an Owner or an Admin. Pass the integration's own environment: the lists span all of them.
 */
export function useCanManageIntegrations(): (environmentId?: string) => boolean {
  const { currentEnvironment, environments } = useEnvironment();
  const has = useHasPermission();

  return useCallback(
    (environmentId = currentEnvironment?._id) =>
      has({ permission: PermissionsEnum.INTEGRATION_WRITE }) &&
      !isRestrictedInProduction(
        has,
        environments?.find(({ _id }) => _id === environmentId)
      ),
    [has, currentEnvironment?._id, environments]
  );
}
