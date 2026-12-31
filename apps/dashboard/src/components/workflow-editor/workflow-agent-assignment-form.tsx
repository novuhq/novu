import {
  DirectionEnum,
  EmailProviderIdEnum,
  PermissionsEnum,
  type WorkflowAgentConfig,
  WorkflowResponseDto,
} from '@novu/shared';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiCloseFill,
  RiExternalLinkLine,
  RiInformationLine,
} from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { getAgentsListQueryKey, listAgents } from '@/api/agents';
import { PageMeta } from '@/components/page-meta';
import { CompactButton } from '@/components/primitives/button-compact';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { SidebarContent, SidebarHeader } from '@/components/side-navigation/sidebar';
import { WorkflowAgentAssignmentEmptyState } from '@/components/workflow-editor/workflow-agent-assignment-empty-state';
import { WorkflowAgentConnectedChannels } from '@/components/workflow-editor/workflow-agent-connected-channels';
import { WorkflowAgentEmailReplyTo } from '@/components/workflow-editor/workflow-agent-email-reply-to';
import { WorkflowAgentSelect } from '@/components/workflow-editor/workflow-agent-select';
import { UpdateWorkflowFn } from '@/components/workflow-editor/workflow-provider';
import { requireEnvironment, useEnvironment } from '@/context/environment/hooks';
import { useAgentRoutes } from '@/hooks/use-agent-routes';
import { useHasPermission } from '@/hooks/use-has-permission';
import { useTelemetry } from '@/hooks/use-telemetry';
import { buildRoute } from '@/utils/routes';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';

const AGENT_TRIGGER_DOCS_URL = 'https://docs.novu.co/agents/get-started/mental-model';

/** Single-item peek: we only need to know whether the environment has any agent at all. */
const AGENTS_PEEK_PARAMS = { after: undefined, before: undefined, limit: 1, identifier: '' };

type WorkflowAgentAssignmentFormProps = {
  workflow: WorkflowResponseDto;
  update: UpdateWorkflowFn;
  isReadOnly?: boolean;
};

export function WorkflowAgentAssignmentForm({ workflow, update, isReadOnly }: WorkflowAgentAssignmentFormProps) {
  const { currentEnvironment } = useEnvironment();
  const agentRoutes = useAgentRoutes();
  const track = useTelemetry();
  const has = useHasPermission();
  const canReadAgents = has({ permission: PermissionsEnum.AGENT_READ });
  const canWriteWorkflow = has({ permission: PermissionsEnum.WORKFLOW_WRITE });
  const isDisabled = Boolean(isReadOnly) || !canWriteWorkflow || !canReadAgents;
  const agentIdentifier = workflow.agent?.identifier ?? null;
  const replyTo = workflow.agent?.providers?.[EmailProviderIdEnum.NovuAgent]?.replyTo;

  const agentsPeekQuery = useQuery({
    queryKey: getAgentsListQueryKey(currentEnvironment?._id, AGENTS_PEEK_PARAMS),
    queryFn: () =>
      listAgents({
        environment: requireEnvironment(currentEnvironment, 'No environment selected'),
        limit: AGENTS_PEEK_PARAMS.limit,
        orderBy: 'updatedAt',
        orderDirection: DirectionEnum.DESC,
      }),
    enabled: Boolean(currentEnvironment) && canReadAgents,
  });

  /**
   * Only treat the environment as agent-less once the peek resolves, so the assigned layout never
   * flashes the empty state. On error we keep the regular layout. A workflow that still points at a
   * deleted agent keeps the select too, so the stale assignment stays visible and clearable.
   */
  const hasNoAgents = !agentIdentifier && agentsPeekQuery.isSuccess && agentsPeekQuery.data.data.length === 0;

  const handleAgentChange = (nextIdentifier: string | null) => {
    if (nextIdentifier && nextIdentifier !== agentIdentifier) {
      track(TelemetryEvent.AGENT_ASSIGNED_TO_WORKFLOW, {
        workflowId: workflow.workflowId,
        workflowName: workflow.name,
        agentIdentifier: nextIdentifier,
        previousAgentIdentifier: agentIdentifier,
      });
    }

    update((current) => ({
      ...current,
      agent: nextIdentifier ? { identifier: nextIdentifier } : null,
    }));
  };

  const handleReplyToChange = (nextReplyTo: string) => {
    if (!agentIdentifier) {
      return;
    }

    const nextAgent: WorkflowAgentConfig = {
      identifier: agentIdentifier,
      providers: {
        ...workflow.agent?.providers,
        [EmailProviderIdEnum.NovuAgent]: {
          ...workflow.agent?.providers?.[EmailProviderIdEnum.NovuAgent],
          replyTo: nextReplyTo,
        },
      },
    };

    update((current) => ({
      ...current,
      agent: nextAgent,
    }));
  };

  return (
    <>
      <PageMeta title={workflow.name} />
      <motion.div
        className={cn('relative flex h-full w-full flex-col')}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0.1 }}
        transition={{ duration: 0.1 }}
      >
        <SidebarHeader className="items-center border-b py-3 text-label-medium-plus font-medium">
          <Link to="../" className="flex items-center">
            <CompactButton icon={RiArrowLeftSLine} variant="ghost" size="md" type="button">
              <span className="sr-only">Back</span>
            </CompactButton>
          </Link>
          <span>Send & reply via agent</span>
          <Link to="../" className="ml-auto flex items-center">
            <CompactButton icon={RiCloseFill} variant="ghost" type="button">
              <span className="sr-only">Close</span>
            </CompactButton>
          </Link>
        </SidebarHeader>

        <SidebarContent size="md">
          <p className="text-fg-muted text-label-xsmall-plus leading-4">
            Send this workflow&apos;s notifications through an agent&apos;s connected channels. Replies route back to
            that agent automatically.
          </p>
        </SidebarContent>

        <SidebarContent size="md" className={cn('gap-1.5', hasNoAgents && 'opacity-40')}>
          <div className="flex w-full items-center gap-px">
            <span className="text-fg-subtle text-label-xsmall-plus">Agent</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="text-fg-muted inline-flex size-4 items-center justify-center">
                  <RiInformationLine className="size-3.5" />
                  <span className="sr-only">About agent assignment</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                Assign a default agent for this workflow. You can still override the agent per trigger later.
              </TooltipContent>
            </Tooltip>
            {canReadAgents && currentEnvironment?.slug && !hasNoAgents ? (
              <Link
                to={buildRoute(agentRoutes.list, { environmentSlug: currentEnvironment.slug })}
                className="text-fg-base text-label-xsmall-plus ml-auto"
              >
                Manage agents
              </Link>
            ) : null}
          </div>
          <WorkflowAgentSelect
            value={agentIdentifier}
            onChange={handleAgentChange}
            disabled={isDisabled}
            empty={hasNoAgents}
          />
          {!canReadAgents ? (
            <p className="text-fg-muted text-[10px] font-medium leading-4">
              You don&apos;t have permission to view agents. The saved assignment is preserved but cannot be changed.
            </p>
          ) : null}
        </SidebarContent>

        {hasNoAgents ? (
          <div className="border-neutral-100 border-t">
            <WorkflowAgentAssignmentEmptyState />
          </div>
        ) : (
          <>
            <div className="bg-subtle border-neutral-100 flex items-center border-t px-3 py-0.5">
              <p className="text-fg-muted flex-1 text-[10px] font-normal leading-3.5 tracking-wide uppercase">
                Connected channels
              </p>
            </div>
            <WorkflowAgentConnectedChannels agentIdentifier={agentIdentifier} />
            {canReadAgents && currentEnvironment?.slug && agentIdentifier ? (
              <Link
                to={buildRoute(agentRoutes.detailsTab, {
                  environmentSlug: currentEnvironment.slug,
                  agentIdentifier: encodeURIComponent(agentIdentifier),
                  agentTab: 'integrations',
                })}
                className="text-fg-base mx-3 mb-2 flex w-fit items-center gap-1 text-label-xsmall-plus"
              >
                Manage Integrations
                <RiArrowRightSLine className="size-4" />
              </Link>
            ) : null}

            {agentIdentifier ? (
              <WorkflowAgentEmailReplyTo
                agentIdentifier={agentIdentifier}
                value={replyTo}
                onChange={handleReplyToChange}
                disabled={isDisabled}
              />
            ) : null}

            <div className="mt-auto px-3 pb-4 pt-2">
              <div className="bg-subtle border-neutral-100 flex gap-3 overflow-hidden rounded-lg border px-3 py-2.5">
                <div className="bg-neutral-500 w-1 shrink-0 self-stretch rounded-full" />
                <p className="text-fg-subtle text-paragraph-xsmall min-w-0 flex-1 leading-4">
                  <span className="font-medium">Note:</span> Need a different agent per notification? Set{' '}
                  <span className="font-code text-[12px] font-medium tracking-tight">agent.identifier</span> at the time
                  of trigger instead.{' '}
                  <a
                    href={AGENT_TRIGGER_DOCS_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-fg-subtle inline-flex items-center gap-0.5 font-medium hover:underline"
                  >
                    Read docs
                    <RiExternalLinkLine className="size-3" />
                  </a>
                </p>
              </div>
            </div>
          </>
        )}
      </motion.div>
    </>
  );
}
