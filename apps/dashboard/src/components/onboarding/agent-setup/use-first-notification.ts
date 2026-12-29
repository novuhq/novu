import type { AgentSetupFirstNotification, AgentSetupProgress, IEnvironment } from '@novu/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getApiKeys } from '@/api/environments';
import { getWorkflowTestData, triggerWorkflow } from '@/api/workflows';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import type { AgentSetupWorkflowPreview } from '@/hooks/use-agent-setup-progress';
import { apiHostnameManager } from '@/utils/api-hostname-manager';
import { QueryKeys } from '@/utils/query-keys';
import {
  buildExamplePayload,
  buildTriggerCommand,
  describeTriggerStatus,
  maskApiKey,
  pickWorkflowToSend,
} from './first-notification';

/** Shown in the command when the user cannot read the Development key. */
const API_KEY_PLACEHOLDER = '<your-secret-key>';

const SEND_FAILED = 'Novu could not send it. Try again.';

// Novu answered the request, but did not start the workflow. The message is for the user.
class WorkflowNotStartedError extends Error {}

/** The third step of the agent setup: send one of the agent's workflows, then see that it was delivered. */
export type FirstNotificationState = {
  /** The workflow that is sent. Absent only when a notification was delivered and no workflow here can be sent. */
  workflow?: AgentSetupWorkflowPreview;
  /** The curl command as the screen shows it: the key is masked. */
  command: string;
  /** False while the Development key is read: a copy would then not have the key. */
  canCopyCommand: boolean;
  /** The copied command has the whole key. False when the user cannot read the key, and the command has a placeholder. */
  hasApiKey: boolean;
  /** Copies the command with the whole key. */
  onCopyCommand: () => Promise<boolean>;
  /** False when Novu does not know the subscriber of the user's app, or the example payload is not ready. */
  canSend: boolean;
  /** Novu knows the subscriber of the user's app. */
  hasSubscriber: boolean;
  isSending: boolean;
  /** Novu started the workflow. The notification is not in the Inbox yet. */
  hasSent: boolean;
  /** Why the last send did not start the workflow. */
  sendError?: string;
  onSend: () => void;
  /** Present only after a notification reached the Inbox. */
  delivered?: AgentSetupFirstNotification;
};

export function useFirstNotification({
  environment,
  progress,
  workflows,
  areWorkflowStepsLoaded,
  enabled,
  onSent,
}: {
  environment: IEnvironment | undefined;
  progress: AgentSetupProgress | undefined;
  workflows: AgentSetupWorkflowPreview[];
  /** Before the steps are read no workflow shows an In-App step, so no workflow is picked. */
  areWorkflowStepsLoaded: boolean;
  enabled: boolean;
  onSent?: () => void;
}): FirstNotificationState | undefined {
  const workflow = areWorkflowStepsLoaded ? pickWorkflowToSend(workflows) : undefined;
  const workflowId = workflow?.workflowId;
  const subscriberId = progress?.inbox?.subscriberId;
  const context = progress?.inbox?.context;
  const delivered = progress?.firstNotification;
  const canRead = enabled && !!environment && !!workflowId;

  // An example payload from the workflow's own schema, with a value of the right type for each field, so a workflow
  // that validates its payload can be sent.
  const {
    data: payload,
    isPending: isPayloadPending,
    refetch: refetchPayload,
  } = useQuery({
    queryKey: [QueryKeys.fetchWorkflowTestData, environment?._id, workflowId, 'agent-setup'],
    queryFn: async () => {
      if (!environment) throw new Error('No environment selected');

      const testData = await getWorkflowTestData({ environment, workflowSlug: workflowId });

      return buildExamplePayload(testData.payload);
    },
    enabled: canRead,
    refetchOnWindowFocus: false,
    meta: { showError: false },
  });

  // The key stays in memory. The screen shows it masked, and only a copy puts the whole key in the clipboard.
  const { data: apiKey, isPending: isApiKeyPending } = useQuery({
    queryKey: [QueryKeys.getApiKeys, environment?._id],
    queryFn: async () => {
      if (!environment) throw new Error('No environment selected');

      return getApiKeys({ environment });
    },
    select: (response) => response.data[0]?.key,
    enabled: canRead,
    refetchOnWindowFocus: false,
    meta: { showError: false },
  });

  const send = useMutation({
    mutationFn: async () => {
      if (!environment || !workflowId || !subscriberId) throw new Error('Nothing to send');

      // A payload read that failed is tried again here. Without the payload nothing is sent: an empty one would not
      // pass a workflow that validates its payload.
      const examplePayload = payload ?? (await refetchPayload()).data;

      if (!examplePayload) throw new Error('The example payload could not be read');

      const { data } = await triggerWorkflow({
        environment,
        name: workflowId,
        to: { subscriberId },
        payload: examplePayload,
        context,
      });
      // The API also answers with success when it did not start the workflow, and says so in the status.
      const notStarted = describeTriggerStatus(data?.status);

      if (notStarted) throw new WorkflowNotStartedError(notStarted);
    },
    onSuccess: onSent,
  });

  if (!enabled || !environment || (!workflow && !delivered)) return undefined;

  const command = (key: string) =>
    workflow
      ? buildTriggerCommand({
          // The host of the selected region: the key works only there.
          apiHost: apiHostnameManager.getHostname(),
          apiKey: key,
          workflowId: workflow.workflowId,
          subscriberId,
          payload,
          context,
        })
      : '';

  return {
    workflow,
    command: command(apiKey ? maskApiKey(apiKey) : API_KEY_PLACEHOLDER),
    canCopyCommand: !isApiKeyPending && !isPayloadPending,
    hasApiKey: Boolean(apiKey),
    onCopyCommand: async () => {
      try {
        await navigator.clipboard.writeText(command(apiKey ?? API_KEY_PLACEHOLDER));

        return true;
      } catch {
        showErrorToast('Could not copy the command.');

        return false;
      }
    },
    canSend: Boolean(workflow) && Boolean(subscriberId) && !isPayloadPending,
    hasSubscriber: Boolean(subscriberId),
    isSending: send.isPending,
    hasSent: send.isSuccess,
    sendError: send.isError
      ? send.error instanceof WorkflowNotStartedError
        ? send.error.message
        : SEND_FAILED
      : undefined,
    onSend: () => send.mutate(),
    delivered,
  };
}
