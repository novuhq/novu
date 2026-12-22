import { Injectable } from '@nestjs/common';
import {
  IntegrationRepository,
  MessageRepository,
  NotificationTemplateRepository,
  SubscriberRepository,
} from '@novu/dal';
import {
  AGENT_SETUP_STEPS,
  type AgentSetupFirstNotification,
  type AgentSetupInbox,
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

type Scope = { organizationId: string; environmentId: string };

/** The Inbox connection as the In-App integration has it. `_subscriberId` is absent for a connection from before it was saved. */
type InboxConnection = { subscriberId?: string; _subscriberId?: string; origin?: string };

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
    private readonly messageRepository: MessageRepository,
    private readonly subscriberRepository: SubscriberRepository
  ) {}

  async execute(command: GetAgentSetupProgressCommand): Promise<AgentSetupProgress> {
    const scope = { organizationId: command.organizationId, environmentId: command.environmentId };

    const [reports, workflows, connection] = await Promise.all([
      this.reports.get(scope),
      this.findWorkflows(scope),
      this.findInboxConnection(scope),
    ]);
    // Both reads need the connection: the first notification counts only for the subscriber the user's app shows.
    const [inbox, firstNotification] = await Promise.all([
      connection ? this.toInbox(scope, connection) : undefined,
      this.findFirstNotification(scope, connection?._subscriberId),
    ]);

    const oldestWorkflow = workflows[workflows.length - 1];
    const derived: Partial<Record<AgentSetupStepEnum, CompletedAt>> = {
      [AgentSetupStepEnum.WORKFLOWS_CREATED]: { completed: workflows.length > 0, at: oldestWorkflow?.createdAt },
      [AgentSetupStepEnum.INBOX_LOADED]: { completed: Boolean(connection) },
      [AgentSetupStepEnum.FIRST_NOTIFICATION]: {
        completed: Boolean(firstNotification),
        at: firstNotification?.deliveredAt,
      },
    };

    const steps = impliedByLaterSteps(AGENT_SETUP_STEPS.map((id) => toStep(id, reports, derived[id])));

    return {
      steps,
      currentStep: steps.find((step) => step.status === 'pending')?.id,
      workflows: workflows.map(({ workflowId, name }) => ({ workflowId, name })),
      lastActivityAt: latest([reports.lastReportAt, workflows[0]?.createdAt]),
      ...(inbox ? { inbox } : {}),
      ...(firstNotification ? { firstNotification } : {}),
    };
  }

  private async findWorkflows(scope: Scope): Promise<(AgentSetupWorkflow & { createdAt?: string })[]> {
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

  /**
   * The API sets `connected` the first time an app that is not Novu's own opens an Inbox session, and saves who
   * opened it. Absent when no app has loaded the Inbox.
   */
  private async findInboxConnection(scope: Scope): Promise<InboxConnection | undefined> {
    const integration = await this.integrationRepository.findOne(
      {
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        channel: ChannelTypeEnum.IN_APP,
        connected: true,
      },
      '_id firstConnection'
    );

    if (!integration) return undefined;

    const { subscriberId, _subscriberId, origin } = integration.firstConnection ?? {};

    return { subscriberId, _subscriberId: _subscriberId ? String(_subscriberId) : undefined, origin };
  }

  /**
   * An Inbox that connected before Novu saved who opened it has no subscriber. The newest subscriber of the
   * environment is then the best one to send to: an app that just loaded the Inbox created it.
   */
  private async toInbox(scope: Scope, connection: InboxConnection): Promise<AgentSetupInbox> {
    if (connection.subscriberId) {
      return { subscriberId: connection.subscriberId, ...(connection.origin ? { origin: connection.origin } : {}) };
    }

    const [newest] = await this.subscriberRepository.find(
      { _environmentId: scope.environmentId, _organizationId: scope.organizationId },
      'subscriberId',
      { limit: 1, sort: { createdAt: -1 } }
    );

    return newest?.subscriberId ? { subscriberId: newest.subscriberId } : {};
  }

  /**
   * The first notification that reached the Inbox of the user's app. An In-App message is in the subscriber's feed
   * as soon as its record exists. Other channels save the record before the provider sends, so they do not count,
   * and neither does a message that ended in an error. When Novu knows which subscriber the app shows, only that
   * subscriber's messages count: a message for someone else is not seen in the app.
   */
  private async findFirstNotification(
    scope: Scope,
    subscriberInternalId?: string
  ): Promise<AgentSetupFirstNotification | undefined> {
    const [message] = await this.messageRepository.find(
      {
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        channel: ChannelTypeEnum.IN_APP,
        status: 'sent',
        ...(subscriberInternalId ? { _subscriberId: subscriberInternalId } : {}),
      },
      'createdAt templateIdentifier subject content',
      { limit: 1, sort: { createdAt: 1 } }
    );

    if (!message) return undefined;

    return {
      ...(message.templateIdentifier ? { workflowId: message.templateIdentifier } : {}),
      ...(message.subject ? { subject: message.subject } : {}),
      ...(typeof message.content === 'string' && message.content ? { body: message.content } : {}),
      deliveredAt: toIso(message.createdAt) ?? new Date().toISOString(),
    };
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
