import { useQuery } from '@tanstack/react-query';
import { getOrganizationBrandEnrichment } from '@/api/organization';
import { pickBrandButtonColor } from '@/components/onboarding/agent-setup/brand-color';
import { IS_CLOUD } from '@/config';
import { useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';

const PENDING_REFETCH_MS = 3000;

/**
 * A button color from the brand looked up for the organization's domain, or `undefined` when there is none. The
 * lookup starts when the organization is created, so it is asked again while it is still running.
 */
export function useOrganizationBrandButtonColor(): string | undefined {
  const { currentEnvironment } = useEnvironment();

  const { data } = useQuery({
    queryKey: [QueryKeys.organizationBrandEnrichment, currentEnvironment?._id],
    // `null`, not `undefined`: a query may not resolve to `undefined`.
    queryFn: async ({ signal }) => {
      if (!currentEnvironment) return null;

      return (await getOrganizationBrandEnrichment({ environment: currentEnvironment, signal })) ?? null;
    },
    enabled: !!currentEnvironment?._id && IS_CLOUD,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? PENDING_REFETCH_MS : false),
  });

  return pickBrandButtonColor(data?.colors);
}
