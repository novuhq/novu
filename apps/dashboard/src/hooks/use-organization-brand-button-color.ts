import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getOrganizationBrandEnrichment } from '@/api/organization';
import { getBrandRefetchInterval, pickBrandButtonColor } from '@/components/onboarding/agent-setup/brand-color';
import { IS_CLOUD } from '@/config';
import { useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';

/**
 * A button color from the brand looked up for the organization's domain, or `undefined` when there is none. The
 * lookup runs in the background after the organization is created, so the brand is asked for again for a while.
 */
export function useOrganizationBrandButtonColor(): string | undefined {
  const { currentEnvironment } = useEnvironment();
  const [firstAskedAt] = useState(() => Date.now());

  const { data } = useQuery({
    queryKey: [QueryKeys.organizationBrandEnrichment, currentEnvironment?._id],
    // `null`, not `undefined`: a query may not resolve to `undefined`.
    queryFn: async ({ signal }) => {
      if (!currentEnvironment) return null;

      return (await getOrganizationBrandEnrichment({ environment: currentEnvironment, signal })) ?? null;
    },
    enabled: !!currentEnvironment?._id && IS_CLOUD,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => getBrandRefetchInterval(query.state.data?.status, Date.now() - firstAskedAt),
  });

  return pickBrandButtonColor(data?.colors);
}
