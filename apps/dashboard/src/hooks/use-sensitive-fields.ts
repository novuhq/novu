import { FeatureFlagsKeysEnum } from '@novu/shared';
import { useQuery } from '@tanstack/react-query';
import { getSensitiveFields } from '@/api/organization';
import { IS_SELF_HOSTED_CE } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { requireEnvironment, useEnvironment } from '@/context/environment/hooks';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { QueryKeys } from '@/utils/query-keys';

const NO_WORDS: string[] = [];

/**
 * The organization's sensitive fields, for any member: the words matched against field names. Empty while no setting
 * uses them, while they load, and where Data privacy isn't available (Community, or the flag off).
 */
export function useSensitiveFields() {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const isDataPrivacyEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED, false);

  const query = useQuery({
    queryKey: [QueryKeys.sensitiveFields, currentOrganization?._id],
    queryFn: async ({ signal }) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await getSensitiveFields({ environment, signal });

      return data.words;
    },
    enabled: !IS_SELF_HOSTED_CE && isDataPrivacyEnabled && !!currentEnvironment?._id && !!currentOrganization?._id,
    staleTime: 5 * 60 * 1000,
    meta: { showError: false },
  });

  return { ...query, words: query.data ?? NO_WORDS };
}
