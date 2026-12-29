import type { IEnvironment } from '@novu/shared';
import { useQuery } from '@tanstack/react-query';
import { getWorkflows } from '@/api/workflows';
import { ONBOARDING_DEMO_WORKFLOW_ID } from '@/config';
import type { AgentSetupWorkflowPreview } from '@/hooks/use-agent-setup-progress';
import { createDemoWorkflow } from '@/hooks/use-init-demo-workflow';
import { QueryKeys } from '@/utils/query-keys';

/** The tag of a workflow the manual setup created: its setup source. */
export const MANUAL_SETUP_WORKFLOW_TAG = 'manual-setup';

async function findDemoWorkflow(environment: IEnvironment): Promise<AgentSetupWorkflowPreview | undefined> {
  const { workflows } = await getWorkflows({ environment, limit: 10, offset: 0, query: ONBOARDING_DEMO_WORKFLOW_ID });
  const workflow = workflows.find((candidate) => candidate.workflowId === ONBOARDING_DEMO_WORKFLOW_ID);

  return workflow
    ? { workflowId: workflow.workflowId, name: workflow.name, stepTypes: workflow.stepTypeOverviews ?? [] }
    : undefined;
}

/**
 * The workflow the manual setup sends: Novu's demo workflow. No agent created a workflow on this path, so the setup
 * creates this one in the given environment when it is not there, and tags it with its setup source. When that fails,
 * the screen says so and offers to try again.
 */
export function useManualSetupWorkflow(environment: IEnvironment | undefined, enabled: boolean) {
  const {
    data: workflow,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: [QueryKeys.fetchWorkflows, environment?._id, 'manual-setup'],
    queryFn: async () => {
      if (!environment) throw new Error('No environment selected');

      const existing = await findDemoWorkflow(environment);

      if (existing) return existing;

      await createDemoWorkflow({ environment, tags: [MANUAL_SETUP_WORKFLOW_TAG], isMissing: true });

      const created = await findDemoWorkflow(environment);

      if (!created) throw new Error('The demo workflow was not created');

      return created;
    },
    enabled: enabled && !!environment,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    meta: { showError: false },
  });

  return {
    workflow,
    isLoaded: !isPending,
    /** Novu could not read or create the workflow, so there is nothing to send yet. */
    hasFailed: isError,
    isRetrying: isError && isFetching,
    retry: () => void refetch(),
  };
}
