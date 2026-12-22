import { Injectable } from '@nestjs/common';
import { IntegrationRepository, MessageRepository, NotificationTemplateRepository } from '@novu/dal';
import {
  AGENT_SETUP_STEPS,
  type AgentSetupProgress,
  AgentSetupStepEnum,
  type AgentSetupStepProgress,
  type AgentSetupWorkflow,
  ChannelTypeEnum,
} from '@novu/shared';
import { type AgentSetupReports, AgentSetupReportsService } from '../../services/agent-setup-reports.service';
import { GetAgentSetupProgressCommand } from './get-agent-setup-progress.command';

/** The workflow Novu's own onboarding creates. It is not the agent's work. */
const ONBOARDING_DEMO_WORKFLOW_ID = 'onboarding-demo-workflow';

/** The setup screen previews the agent's workflows. A setup creates a handful; more than this is not a setup. */
const MAX_WORKFLOWS = 50;

type CompletedAt = { completed: boolean; at?: string };

/**
 * The progress of the agent setup of one environment. Three steps are what the agent reported (kept in the cache for
 * a day). The other three are read from Novu's own data, as the dashboard's getting-started steps are, so they stay
 * true after the reports are gone.
 */
@Injectable()
export class GetAgentSetupProgress {
  constructor(
    private readonly reports: AgentSetupReportsService,
    private readonly notificationTemplateRepository: NotificationTemplateRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly messageRepository: MessageRepository
  ) {}

  async execute(command: GetAgentSetupProgressCommand): Promise<AgentSetupProgress> {
    const scope = { organizationId: command.organizationId, environmentId: command.environmentId };

    const [reports, workflows, inboxLoaded, firstNotification] = await Promise.all([
      this.reports.get(scope),
      this.findWorkflows(scope),
      this.isInboxLoaded(scope),
      this.findFirstNotification(scope),
    ]);

    const oldestWorkflow = workflows[workflows.length - 1];
    const derived: Partial<Record<AgentSetupStepEnum, CompletedAt>> = {
      [AgentSetupStepEnum.WORKFLOWS_CREATED]: { completed: workflows.length > 0, at: oldestWorkflow?.createdAt },
      [AgentSetupStepEnum.INBOX_LOADED]: { completed: inboxLoaded },
      [AgentSetupStepEnum.FIRST_NOTIFICATION]: { completed: Boolean(firstNotification), at: firstNotification },
    };

    const steps = impliedByLaterSteps(AGENT_SETUP_STEPS.map((id) => toStep(id, reports, derived[id])));

    return {
      steps,
      currentStep: steps.find((step) => step.status === 'pending')?.id,
      workflows: workflows.map(({ workflowId, name }) => ({ workflowId, name })),
      lastActivityAt: latest([reports.lastReportAt, workflows[0]?.createdAt]),
    };
  }

  private async findWorkflows(scope: {
    organizationId: string;
    environmentId: string;
  }): Promise<(AgentSetupWorkflow & { createdAt?: string })[]> {
    const workflows = await this.notificationTemplateRepository.find(
      { _environmentId: scope.environmentId, _organizationId: scope.organizationId },
      'name triggers createdAt',
      { limit: MAX_WORKFLOWS, sort: { createdAt: -1 } }
    );

    return workflows
      .map((workflow) => ({
        workflowId: workflow.triggers?.[0]?.identifier ?? '',
        name: workflow.name,
        createdAt: toIso(workflow.createdAt),
      }))
      .filter((workflow) => workflow.workflowId && workflow.workflowId !== ONBOARDING_DEMO_WORKFLOW_ID);
  }

  /** The API sets `connected` the first time an app that is not Novu's own opens an Inbox session. */
  private async isInboxLoaded(scope: { organizationId: string; environmentId: string }): Promise<boolean> {
    const integration = await this.integrationRepository.findOne(
      {
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        channel: ChannelTypeEnum.IN_APP,
        connected: true,
      },
      '_id'
    );

    return Boolean(integration);
  }

  /**
   * The time of the first notification that reached an Inbox. An In-App message is in the subscriber's feed as soon as
   * its record exists. Other channels save the record before the provider sends, so they do not count, and neither
   * does a message that ended in an error.
   */
  private async findFirstNotification(scope: {
    organizationId: string;
    environmentId: string;
  }): Promise<string | undefined> {
    const [message] = await this.messageRepository.find(
      {
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        channel: ChannelTypeEnum.IN_APP,
        status: 'sent',
      },
      'createdAt',
      { limit: 1, sort: { createdAt: 1 } }
    );

    return message ? (toIso(message.createdAt) ?? new Date().toISOString()) : undefined;
  }
}

function toStep(
  id: AgentSetupStepEnum,
  reports: AgentSetupReports,
  derived: CompletedAt | undefined
): AgentSetupStepProgress {
  if (derived) {
    return derived.completed
      ? { id, status: 'completed', ...(derived.at ? { completedAt: derived.at } : {}) }
      : { id, status: 'pending' };
  }

  const report = reports.steps[id];

  return report
    ? { id, status: 'completed', completedAt: report.at, ...(report.note ? { note: report.note } : {}) }
    : { id, status: 'pending' };
}

/**
 * A step the agent never reported, or whose report is gone, is still done when a later step that needs it is done:
 * a workflow cannot exist before the agent signed in, and an app cannot load the Inbox before the Inbox is in its code.
 */
function impliedByLaterSteps(steps: AgentSetupStepProgress[]): AgentSetupStepProgress[] {
  const done = (id: AgentSetupStepEnum) => steps.some((step) => step.id === id && step.status === 'completed');
  const impliedBy: Partial<Record<AgentSetupStepEnum, AgentSetupStepEnum>> = {
    [AgentSetupStepEnum.SIGNED_IN]: AgentSetupStepEnum.WORKFLOWS_CREATED,
    [AgentSetupStepEnum.EVENTS_FOUND]: AgentSetupStepEnum.WORKFLOWS_CREATED,
    [AgentSetupStepEnum.INBOX_ADDED]: AgentSetupStepEnum.INBOX_LOADED,
  };

  return steps.map((step) => {
    const later = impliedBy[step.id];

    return step.status === 'pending' && later && done(later) ? { id: step.id, status: 'completed' } : step;
  });
}

function latest(times: (string | undefined)[]): string | undefined {
  const known = times.filter((time): time is string => Boolean(time)).sort();

  return known[known.length - 1];
}

function toIso(value: unknown): string | undefined {
  if (!value) {
    return undefined;
  }

  const date = value instanceof Date ? value : new Date(String(value));

  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
