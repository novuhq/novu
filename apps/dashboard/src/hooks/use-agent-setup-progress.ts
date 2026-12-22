import { type AgentSetupProgress, EnvironmentTypeEnum, type StepTypeEnum } from '@novu/shared';
import { useQuery } from '@tanstack/react-query';
import { getAgentSetupProgress } from '@/api/agent-setup';
import { getWorkflows } from '@/api/workflows';
import { useEnvironment } from '@/context/environment/hooks';
import { QueryKeys } from '@/utils/query-keys';

const POLL_INTERVAL_MS = 2000;
const WORKFLOW_STEPS_POLL_INTERVAL_MS = 5000;

export type AgentSetupWorkflowPreview = { workflowId: string; name: string; stepTypes: StepTypeEnum[] };

/**
 * The live progress of the agent setup. The prompt tells the agent to work on Development, so that environment is
 * read, whichever one the user has selected. The data is polled: it changes a few times in a setup of some minutes.
 */
export function useAgentSetupProgress({ enabled = true }: { enabled?: boolean } = {}) {
  const { currentEnvironment, environments } = useEnvironment();
  const environment =
    environments?.find((candidate) => candidate.type === EnvironmentTypeEnum.DEV) ?? currentEnvironment;

  const { data: progress } = useQuery<AgentSetupProgress>({
    queryKey: [QueryKeys.fetchAgentSetupProgress, environment?._id],
    queryFn: () => {
      if (!environment) throw new Error('No environment selected');

      return getAgentSetupProgress({ environment });
    },
    enabled: enabled && !!environment,
    refetchInterval: POLL_INTERVAL_MS,
    refetchOnWindowFocus: false,
    retry: false,
    // The screen is a place to wait. A failed poll keeps the last progress and the next poll tries again.
  });

  const workflowIds = progress?.workflows.map((workflow) => workflow.workflowId) ?? [];

  // The progress has the names of the workflows. Their steps come from the workflow list. It is read again when the
  // agent creates a workflow, and polled at a slower rate, because the agent can also change the steps of a workflow.
  const { data: stepTypesByWorkflow } = useQuery({
    queryKey: [QueryKeys.fetchWorkflows, environment?._id, 'agent-setup', workflowIds.join(',')],
    queryFn: async () => {
      if (!environment) throw new Error('No environment selected');

      const { workflows } = await getWorkflows({ environment, limit: 50, offset: 0, query: '' });

      return Object.fromEntries(workflows.map((workflow) => [workflow.workflowId, workflow.stepTypeOverviews ?? []]));
    },
    enabled: enabled && !!environment && workflowIds.length > 0,
    refetchInterval: WORKFLOW_STEPS_POLL_INTERVAL_MS,
    refetchOnWindowFocus: false,
  });

  const workflows: AgentSetupWorkflowPreview[] = (progress?.workflows ?? []).map((workflow) => ({
    ...workflow,
    stepTypes: stepTypesByWorkflow?.[workflow.workflowId] ?? [],
  }));

  // Until the steps are read, a workflow shows no steps. That is not the same as a workflow without steps.
  const areWorkflowStepsLoaded = Boolean(progress) && (workflowIds.length === 0 || stepTypesByWorkflow !== undefined);

  return { progress, workflows, areWorkflowStepsLoaded, environment };
}
