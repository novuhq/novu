import type { DataPrivacySettings } from '@novu/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type DataPrivacySettingsChanges, getDataPrivacySettings, updateDataPrivacySettings } from '@/api/organization';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { useAuth } from '@/context/auth/hooks';
import { requireEnvironment, useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';

const SETTINGS_STALE_TIME_MS = 5 * 60 * 1000;

function useDataPrivacySettingsQueryKey() {
  const { currentOrganization } = useAuth();

  return [QueryKeys.dataPrivacySettings, currentOrganization?._id];
}

/**
 * The organization's Data privacy settings, for every member. Read only while `enabled`, which the gate turns on once
 * the edition, the flag and the plan allow it. Every schema editor reads them too, so a read stays fresh for five
 * minutes and a save replaces it. A refused read isn't retried, not even when another reader mounts: Data privacy
 * stays hidden.
 */
export function useDataPrivacySettings({ enabled }: { enabled: boolean }) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const queryKey = useDataPrivacySettingsQueryKey();

  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await getDataPrivacySettings({ environment, signal });

      return data;
    },
    enabled: enabled && !!currentEnvironment?._id && !!currentOrganization?._id,
    staleTime: SETTINGS_STALE_TIME_MS,
    retry: false,
    retryOnMount: false,
    meta: { showError: false },
  });
}

/** Saves Hide, Filter and the word list. The reply is the saved settings, which every reader of the query then sees. */
export function useUpdateDataPrivacySettings() {
  const { currentEnvironment } = useEnvironment();
  const queryClient = useQueryClient();
  const queryKey = useDataPrivacySettingsQueryKey();

  return useMutation<DataPrivacySettings, Error, DataPrivacySettingsChanges>({
    mutationFn: async (changes) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await updateDataPrivacySettings({ data: changes, environment });

      return data;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<DataPrivacySettings>(queryKey, saved);
    },
    onError: (error) => {
      showErrorToast(
        error.message || 'There was an error saving the Data privacy settings.',
        'Failed to save settings'
      );
    },
  });
}
