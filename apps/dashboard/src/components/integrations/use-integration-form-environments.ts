import type { IEnvironment } from '@novu/shared';
import { useSearchParams } from 'react-router-dom';
import { useEnvironment } from '@/context/environment/hooks';
import { useCanManageIntegrations } from '@/hooks/use-can-manage-integrations';

/**
 * The environments an integration form works with, and the one a new integration starts in. A new one goes only where
 * the member may add it, so Production is left out for an Author, also when a Copilot setup link names it.
 */
export function useIntegrationFormEnvironments(mode: 'create' | 'update'): {
  environments: IEnvironment[] | undefined;
  defaultEnvironmentId: string | undefined;
} {
  const [searchParams] = useSearchParams();
  const { currentEnvironment, environments: allEnvironments } = useEnvironment();
  const canManage = useCanManageIntegrations();
  const environments = mode === 'create' ? allEnvironments?.filter(({ _id }) => canManage(_id)) : allEnvironments;

  const findEnvironment = (id?: string | null) => environments?.find(({ _id }) => _id === id)?._id;
  const linkedEnvironmentId = findEnvironment(searchParams.get('environmentId'));
  // The form fills its environment once, so it waits for the current one instead of starting in another.
  const startEnvironmentId = currentEnvironment && (findEnvironment(currentEnvironment._id) ?? environments?.[0]?._id);

  return { environments, defaultEnvironmentId: linkedEnvironmentId ?? startEnvironmentId };
}
