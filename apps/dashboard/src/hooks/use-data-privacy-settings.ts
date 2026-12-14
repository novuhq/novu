import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type DataPrivacySettingsChanges,
  type DataPrivacySettingsResponse,
  getDataPrivacySettings,
  updateDataPrivacySettings,
} from '@/api/organization';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { useAuth } from '@/context/auth/hooks';
import { requireEnvironment, useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';

function useDataPrivacySettingsQueryKey() {
  const { currentOrganization } = useAuth();

  return [QueryKeys.dataPrivacySettings, currentOrganization?._id];
}

/**
 * The organization's Data privacy settings, for owners and admins. Read only while `enabled`, which the gate turns on
 * once the edition, the flag, the plan and the member's permissions allow it. A refused read isn't retried: the
 * section stays hidden.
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
    retry: false,
    meta: { showError: false },
  });
}

/**
 * Saves Hide, Filter and the word list. The reply is the saved settings. The sensitive fields every member reads
 * depend on all three, so they're read again.
 */
export function useUpdateDataPrivacySettings() {
  const { currentEnvironment } = useEnvironment();
  const queryClient = useQueryClient();
  const queryKey = useDataPrivacySettingsQueryKey();

  return useMutation<DataPrivacySettingsResponse, Error, DataPrivacySettingsChanges>({
    mutationFn: async (changes) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await updateDataPrivacySettings({ data: changes, environment });

      return data;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<DataPrivacySettingsResponse>(queryKey, saved);
      void queryClient.invalidateQueries({ queryKey: [QueryKeys.sensitiveFields] });
    },
    onError: (error) => {
      showErrorToast(
        error.message || 'There was an error saving the Data privacy settings.',
        'Failed to save settings'
      );
    },
  });
}
