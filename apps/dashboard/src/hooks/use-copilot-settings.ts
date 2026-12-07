import { resolveCopilotSettings } from '@novu/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type CopilotSettings,
  type CopilotSettingsChanges,
  getCopilotAdminCount,
  getCopilotPreviousUse,
  getCopilotSettings,
  updateCopilotSettings,
} from '@/api/organization';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { IS_CLOUD } from '@/config';
import { useAuth } from '@/context/auth/hooks';
import { requireEnvironment, useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';
import { getOptimisticCopilotSettings } from './copilot-settings-cache';

function useCopilotSettingsQueryKey() {
  const { currentOrganization } = useAuth();

  return [QueryKeys.copilotSettings, currentOrganization?._id];
}

function useCanReadCopilotSettings(): boolean {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();

  return IS_CLOUD && !!currentEnvironment?._id && !!currentOrganization?._id;
}

/**
 * The organization's Copilot switches. The dashboard and Slack read as off until the settings load, and when they fail
 * to. `data` also carries who turned Copilot on and when.
 */
export function useCopilotSettings() {
  const { currentEnvironment } = useEnvironment();
  const queryKey = useCopilotSettingsQueryKey();
  const canRead = useCanReadCopilotSettings();

  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await getCopilotSettings({ environment, signal });

      return data;
    },
    enabled: canRead,
    staleTime: 60 * 1000,
    meta: { showError: false },
  });

  return { ...query, settings: resolveCopilotSettings(query.data) };
}

/** How many members can turn Copilot on, for members who have to ask one of them. */
export function useCopilotAdminCount() {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization } = useAuth();
  const canRead = useCanReadCopilotSettings();

  return useQuery({
    queryKey: [QueryKeys.copilotAdminCount, currentOrganization?._id],
    queryFn: async ({ signal }) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await getCopilotAdminCount({ environment, signal });

      return data.count;
    },
    enabled: canRead,
    staleTime: 5 * 60 * 1000,
    meta: { showError: false },
  });
}

/**
 * Whether the signed-in member chatted with the previous Copilot, so the card under a question asked while Copilot is
 * off tells them it has a new experience. Read only while Copilot is off.
 */
export function useCopilotPreviousUse({ enabled }: { enabled: boolean }) {
  const { currentEnvironment } = useEnvironment();
  const { currentOrganization, currentUser } = useAuth();
  const canRead = useCanReadCopilotSettings();

  return useQuery({
    queryKey: [QueryKeys.copilotPreviousUse, currentOrganization?._id, currentUser?._id],
    queryFn: async ({ signal }) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await getCopilotPreviousUse({ environment, signal });

      return data.hasUsedPreviousCopilot;
    },
    enabled: enabled && canRead,
    // Using the previous Copilot is in the past, so the answer doesn't change.
    staleTime: Number.POSITIVE_INFINITY,
    meta: { showError: false },
  });
}

export function useUpdateCopilotSettings() {
  const { currentEnvironment } = useEnvironment();
  const queryClient = useQueryClient();
  const queryKey = useCopilotSettingsQueryKey();
  const mutationKey = [...queryKey, 'update'];

  return useMutation<
    CopilotSettings,
    Error,
    CopilotSettingsChanges,
    { previous?: CopilotSettings; isOptimistic: boolean }
  >({
    mutationKey,
    mutationFn: async (changes) => {
      const environment = requireEnvironment(currentEnvironment, 'No current environment selected');
      const { data } = await updateCopilotSettings({ data: changes, environment });

      return data;
    },
    onMutate: async (changes) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<CopilotSettings>(queryKey);
      const optimistic = getOptimisticCopilotSettings(previous, changes);

      if (optimistic) {
        queryClient.setQueryData<CopilotSettings>(queryKey, optimistic);
      }

      return { previous, isOptimistic: !!optimistic };
    },
    onError: (error, _changes, context) => {
      if (context?.isOptimistic) {
        queryClient.setQueryData(queryKey, context.previous);
      }

      showErrorToast(error.message || 'There was an error updating the Copilot settings.', 'Failed to update settings');
    },
    // The reply is the saved settings, with who turned Copilot on, so the switch shows on as soon as the save lands even
    // if reading the settings again fails. Overlapping saves can reply out of order: only the last one in flight writes
    // its reply, and the settings are read again once it settles, without holding the save until that read lands.
    onSuccess: (saved) => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        queryClient.setQueryData<CopilotSettings>(queryKey, saved);
      }
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
}
