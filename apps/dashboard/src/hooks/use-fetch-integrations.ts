import { IIntegration } from '@novu/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { getIntegrations } from '@/api/integrations';
import { useEnvironment } from '../context/environment/hooks';
import { QueryKeys } from '../utils/query-keys';

export function useFetchIntegrations({
  refetchInterval,
  refetchOnWindowFocus,
  currentEnvironmentOnly = false,
}: {
  refetchInterval?: number;
  refetchOnWindowFocus?: boolean;
  /**
   * `/integrations` answers with every environment of the organization for a dashboard session.
   * Pickers that link an integration to an environment-scoped resource (an agent) must only offer
   * the current environment's rows.
   */
  currentEnvironmentOnly?: boolean;
} = {}) {
  const { currentEnvironment } = useEnvironment();
  const currentEnvironmentId = currentEnvironment?._id;

  const selectCurrentEnvironment = useCallback(
    (data: IIntegration[]) => data.filter((integration) => integration._environmentId === currentEnvironmentId),
    [currentEnvironmentId]
  );

  const { data: integrations, ...rest } = useQuery<IIntegration[]>({
    queryKey: [QueryKeys.fetchIntegrations, currentEnvironmentId],
    queryFn: () => {
      if (!currentEnvironment) throw new Error('No environment selected');

      return getIntegrations({ environment: currentEnvironment });
    },
    select: currentEnvironmentOnly ? selectCurrentEnvironment : undefined,
    refetchInterval,
    refetchOnWindowFocus,
    enabled: !!currentEnvironmentId,
  });

  return {
    integrations,
    ...rest,
  };
}
