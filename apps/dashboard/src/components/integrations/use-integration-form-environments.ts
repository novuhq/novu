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

  const defaultEnvironment =
    [searchParams.get('environmentId'), currentEnvironment?._id]
      .map((id) => environments?.find((environment) => environment._id === id))
      .find(Boolean) ?? environments?.[0];

  return { environments, defaultEnvironmentId: defaultEnvironment?._id };
}
