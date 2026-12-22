import {
  type AgentSetupFirstNotification,
  type AgentSetupProgress,
  createMockObjectFromSchema,
  type IEnvironment,
} from '@novu/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getApiKeys } from '@/api/environments';
import { getWorkflowTestData, triggerWorkflow } from '@/api/workflows';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { API_HOSTNAME } from '@/config';
import type { AgentSetupWorkflowPreview } from '@/hooks/use-agent-setup-progress';
import { QueryKeys } from '@/utils/query-keys';
import { buildTriggerCommand, maskApiKey, pickWorkflowToSend } from './first-notification';

/** Shown in the command when the user cannot read the Development key. */
const API_KEY_PLACEHOLDER = '<your-secret-key>';

/** The third step of the agent setup: send one of the agent's workflows, then see that it was delivered. */
export type FirstNotificationState = {
  workflow: AgentSetupWorkflowPreview;
  /** The curl command as the screen shows it: the key is masked. */
  command: string;
  /** Copies the command with the whole key. */
  onCopyCommand: () => Promise<boolean>;
  /** False when Novu does not know the subscriber of the user's app. */
  canSend: boolean;
  isSending: boolean;
  /** Novu accepted the request. The notification is not in the Inbox yet. */
  hasSent: boolean;
  hasSendFailed: boolean;
  onSend: () => void;
  /** Present only after a notification reached the Inbox. */
  delivered?: AgentSetupFirstNotification;
};

export function useFirstNotification({
  environment,
  progress,
  workflows,
  enabled,
  onSent,
}: {
  environment: IEnvironment | undefined;
  progress: AgentSetupProgress | undefined;
  workflows: AgentSetupWorkflowPreview[];
  enabled: boolean;
  onSent?: () => void;
}): FirstNotificationState | undefined {
  const workflow = pickWorkflowToSend(workflows);
  const workflowId = workflow?.workflowId;
  const subscriberId = progress?.inbox?.subscriberId;
  const isEnabled = enabled && !!environment && !!workflowId;

  // An example payload from the workflow's own schema, so a workflow with required fields can be sent.
  const { data: payload } = useQuery({
    queryKey: [QueryKeys.fetchWorkflowTestData, environment?._id, workflowId, 'agent-setup'],
    queryFn: async () => {
      if (!environment) throw new Error('No environment selected');

      const testData = await getWorkflowTestData({ environment, workflowSlug: workflowId });

      return createMockObjectFromSchema(testData.payload ?? {});
    },
    enabled: isEnabled,
    refetchOnWindowFocus: false,
    meta: { showError: false },
  });

  // The key stays in memory. The screen shows it masked, and only a copy puts the whole key in the clipboard.
  const { data: apiKey } = useQuery({
    queryKey: [QueryKeys.getApiKeys, environment?._id],
    queryFn: async () => {
      if (!environment) throw new Error('No environment selected');

      return getApiKeys({ environment });
    },
    select: (response) => response.data[0]?.key,
    enabled: isEnabled,
    refetchOnWindowFocus: false,
    meta: { showError: false },
  });

  const send = useMutation({
    mutationFn: async () => {
      if (!environment || !workflowId || !subscriberId) throw new Error('Nothing to send');

      return triggerWorkflow({ environment, name: workflowId, to: { subscriberId }, payload: payload ?? {} });
    },
    onSuccess: onSent,
  });

  if (!isEnabled || !workflow) return undefined;

  const command = (key: string) =>
    buildTriggerCommand({ apiHost: API_HOSTNAME, apiKey: key, workflowId: workflow.workflowId, subscriberId, payload });

  return {
    workflow,
    command: command(apiKey ? maskApiKey(apiKey) : API_KEY_PLACEHOLDER),
    onCopyCommand: async () => {
      try {
        await navigator.clipboard.writeText(command(apiKey ?? API_KEY_PLACEHOLDER));

        return true;
      } catch {
        showErrorToast('Could not copy the command.');

        return false;
      }
    },
    canSend: Boolean(subscriberId),
    isSending: send.isPending,
    hasSent: send.isSuccess,
    hasSendFailed: send.isError,
    onSend: () => send.mutate(),
    delivered: progress?.firstNotification,
  };
}
