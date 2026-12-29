import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { getNextStepSignals } from '@/api/agent-setup';
import { getWorkflows } from '@/api/workflows';
import { docsUrl } from '@/components/help-panel';
import { AGENT_SETUP_PROMPT } from '@/components/onboarding/agent-setup/coding-agents';
import { ONBOARDING_DEMO_WORKFLOW_ID } from '@/config';
import { useEnvironment } from '@/context/environment/hooks';
import { useFetchIntegrations } from '@/hooks/use-fetch-integrations';
import { useFetchWorkflows } from '@/hooks/use-fetch-workflows';
import { useTelemetry } from '@/hooks/use-telemetry';
import { QueryKeys } from '@/utils/query-keys';
import { buildRoute, ROUTES } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import { MCP_DOCS_URL } from './get-started-prompts';
import {
  buildGetStartedSteps,
  type GetStartedStep,
  type GetStartedStepId,
  hasConnectedInbox,
  hasOwnEmailProvider,
} from './get-started-steps';

const PRODUCTION_ENVIRONMENT = 'Production';
const DEVELOPMENT_ENVIRONMENT = 'Development';

export type UseGetStartedSetupResult = {
  steps: GetStartedStep[];
  /** The id of a workflow the organization made, for the prompts that name one. */
  workflowId?: string;
  isLoading: boolean;
  runStepAction: (stepId: GetStartedStepId) => void;
  trackPromptCopied: (id: string) => void;
  /** Opens the docs page that shows how to connect each MCP client. */
  openMcpDocs: () => void;
  openDocs: () => void;
};

/** What the Get started screen knows about the organization, and where each of its steps leads. */
export function useGetStartedSetup({ enabled }: { enabled: boolean }): UseGetStartedSetupResult {
  const navigate = useNavigate();
  const telemetry = useTelemetry();
  const { currentEnvironment, environments } = useEnvironment();

  // The steps before publishing are done in Development, also when the user reads the screen in Production.
  const developmentEnvironment = useMemo(
    () => environments?.find((environment) => environment.name === DEVELOPMENT_ENVIRONMENT) ?? currentEnvironment,
    [currentEnvironment, environments]
  );
  const environmentSlug = developmentEnvironment?.slug ?? '';

  const workflowsQuery = useFetchWorkflows({ limit: 12 });
  const { integrations } = useFetchIntegrations();

  const productionEnvironment = useMemo(
    () => environments?.find((environment) => environment.name === PRODUCTION_ENVIRONMENT),
    [environments]
  );

  // One workflow in Production is enough to know that the user published. Publishing refreshes this list: see
  // `usePublishEnvironments`.
  const productionWorkflowsQuery = useQuery({
    queryKey: [QueryKeys.fetchWorkflows, productionEnvironment?._id, { limit: 1, purpose: 'get-started' }],
    queryFn: () => {
      if (!productionEnvironment) {
        throw new Error('No Production environment');
      }

      return getWorkflows({ environment: productionEnvironment, limit: 1, offset: 0, query: '' });
    },
    enabled: enabled && Boolean(productionEnvironment?._id),
    refetchOnWindowFocus: true,
  });

  // The API reads this from its request log. Without an answer the step shows as not done.
  const signalsQuery = useQuery({
    queryKey: ['get-started-next-step-signals', developmentEnvironment?._id],
    queryFn: () => {
      if (!developmentEnvironment) {
        throw new Error('No Development environment');
      }

      return getNextStepSignals({ environment: developmentEnvironment });
    },
    enabled: enabled && Boolean(developmentEnvironment?._id),
    refetchOnWindowFocus: true,
    retry: false,
  });

  const workflowId = useMemo(
    () =>
      (workflowsQuery.data?.workflows ?? []).find((workflow) => workflow.workflowId !== ONBOARDING_DEMO_WORKFLOW_ID)
        ?.workflowId,
    [workflowsQuery.data?.workflows]
  );

  const steps = useMemo(
    () =>
      buildGetStartedSteps({
        workflowId,
        hasEmailProvider: hasOwnEmailProvider(integrations),
        hasInbox: hasConnectedInbox(integrations),
        hasTriggeredWithSecretKey: signalsQuery.data?.triggeredWithSecretKey ?? false,
        hasProductionWorkflow: (productionWorkflowsQuery.data?.totalCount ?? 0) > 0,
        setupPrompt: AGENT_SETUP_PROMPT,
      }),
    [integrations, productionWorkflowsQuery.data?.totalCount, signalsQuery.data?.triggeredWithSecretKey, workflowId]
  );

  const runStepAction = useCallback(
    (stepId: GetStartedStepId) => {
      telemetry(TelemetryEvent.WELCOME_STEP_CLICKED, { stepId, variant: 'get-started' });

      switch (stepId) {
        case 'create-workflow':
          void navigate(buildRoute(ROUTES.WORKFLOWS_CREATE, { environmentSlug }));
          break;
        case 'connect-email':
          void navigate(ROUTES.INTEGRATIONS_CONNECT);
          break;
        case 'add-inbox':
          void navigate(ROUTES.INBOX_USECASE);
          break;
        case 'trigger-from-app':
          void navigate(buildRoute(ROUTES.API_KEYS, { environmentSlug }));
          break;
        default:
          break;
      }
    },
    [environmentSlug, navigate, telemetry]
  );

  const trackPromptCopied = useCallback(
    (id: string) => {
      telemetry(TelemetryEvent.WELCOME_STEP_CLICKED, { stepId: `${id}-prompt`, variant: 'get-started' });
    },
    [telemetry]
  );

  const openMcpDocs = useCallback(() => {
    telemetry(TelemetryEvent.WELCOME_STEP_CLICKED, { stepId: 'connect-mcp', variant: 'get-started' });
    window.open(MCP_DOCS_URL, '_blank', 'noopener,noreferrer');
  }, [telemetry]);

  const openDocs = useCallback(() => {
    window.open(docsUrl('/platform/quickstart'), '_blank', 'noopener,noreferrer');
  }, []);

  return {
    steps,
    workflowId,
    isLoading: workflowsQuery.isLoading || integrations === undefined,
    runStepAction,
    trackPromptCopied,
    openMcpDocs,
    openDocs,
  };
}
