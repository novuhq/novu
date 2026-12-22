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
 * creates this one in the given environment when it is not there, and tags it with its setup source.
 */
export function useManualSetupWorkflow(environment: IEnvironment | undefined, enabled: boolean) {
  const { data: workflow, isPending } = useQuery({
    queryKey: [QueryKeys.fetchWorkflows, environment?._id, 'manual-setup'],
    queryFn: async () => {
      if (!environment) throw new Error('No environment selected');

      const existing = await findDemoWorkflow(environment);

      if (existing) return existing;

      await createDemoWorkflow({ environment, tags: [MANUAL_SETUP_WORKFLOW_TAG] });

      // A query cannot return undefined.
      return (await findDemoWorkflow(environment)) ?? null;
    },
    enabled: enabled && !!environment,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    meta: { showError: false },
  });

  return { workflow: workflow ?? undefined, isLoaded: !isPending };
}
