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
  type InboxTheme,
  sanitizeInboxTheme,
} from '@novu/shared';
import { type AgentSetupReports, AgentSetupReportsService } from '../../services/agent-setup-reports.service';
import { GetAgentSetupProgressCommand } from './get-agent-setup-progress.command';

/** The workflow Novu's own onboarding creates. It is not the agent's work. */
const ONBOARDING_DEMO_WORKFLOW_ID = 'onboarding-demo-workflow';

/** The setup screen previews the agent's workflows. A setup creates a handful; more than this is not a setup. */
const MAX_WORKFLOWS = 50;

type CompletedAt = { completed: boolean; at?: string };

type Scope = { organizationId: string; environmentId: string };

/** The Inbox connection as the In-App integration has it. A connection from before Novu saved it has no fields. */
type InboxConnection = {
  subscriberId?: string;
  _subscriberId?: string;
  origin?: string;
  contextKeys?: string[];
  theme?: InboxTheme;
};

/**
 * The subscriber of the user's app, as far as Novu knows it. The same one is sent to and checked for delivery.
 * `contextKeys` is absent when Novu does not know the context of the app's Inbox.
 */
type InboxTarget = {
  subscriberId: string;
  _subscriberId: string;
  origin?: string;
  contextKeys?: string[];
  theme?: InboxTheme;
};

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
    // The first notification counts only for the subscriber the user's app shows, so that subscriber is found first.
    const target = connection ? await this.findInboxTarget(scope, connection) : undefined;
    const firstNotification = target ? await this.findFirstNotification(scope, target) : undefined;
    const inbox = connection ? toInbox(target) : undefined;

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

    const { subscriberId, _subscriberId, origin, contextKeys, theme } = integration.firstConnection ?? {};

    return {
      subscriberId,
      _subscriberId: _subscriberId ? String(_subscriberId) : undefined,
      origin,
      contextKeys,
      // The saved theme is cleaned again on the way out: the dashboard puts its values in a style sheet.
      theme: sanitizeInboxTheme(theme),
    };
  }

  /**
   * An Inbox that connected before Novu saved who opened it has no subscriber. The newest subscriber of the
   * environment is then the best one to send to: an app that just loaded the Inbox created it. Without any
   * subscriber there is no one to send to, and nothing counts as delivered.
   */
  private async findInboxTarget(scope: Scope, connection: InboxConnection): Promise<InboxTarget | undefined> {
    if (connection.subscriberId && connection._subscriberId) {
      // The subscriber can be deleted and created again after the Inbox connected. The new record then gets the
      // messages, so the delivery is checked for the record the subscriber id has now.
      const current = await this.subscriberRepository.findOne(
        {
          _environmentId: scope.environmentId,
          _organizationId: scope.organizationId,
          subscriberId: connection.subscriberId,
        },
        '_id'
      );

      return {
        subscriberId: connection.subscriberId,
        _subscriberId: current ? String(current._id) : connection._subscriberId,
        origin: connection.origin,
        contextKeys: connection.contextKeys ?? [],
        theme: connection.theme,
      };
    }

    const [newest] = await this.subscriberRepository.find(
      { _environmentId: scope.environmentId, _organizationId: scope.organizationId },
      '_id subscriberId',
      { limit: 1, sort: { createdAt: -1 } }
    );

    return newest?.subscriberId ? { subscriberId: newest.subscriberId, _subscriberId: String(newest._id) } : undefined;
  }

  /**
   * The first notification that reached the Inbox of the user's app. An In-App message is in the subscriber's feed
   * as soon as its record exists. Other channels save the record before the provider sends, so they do not count,
   * and neither does a message that ended in an error. Only a message for the subscriber of the app counts, and
   * only with the context of the app's Inbox: that Inbox does not show a message with another context.
   */
  private async findFirstNotification(
    scope: Scope,
    target: InboxTarget
  ): Promise<AgentSetupFirstNotification | undefined> {
    const [message] = await this.messageRepository.find(
      {
        _environmentId: scope.environmentId,
        _organizationId: scope.organizationId,
        _subscriberId: target._subscriberId,
        channel: ChannelTypeEnum.IN_APP,
        status: 'sent',
        // The Inbox's own match: no context also matches a message from before messages had context keys.
        ...(target.contextKeys ? this.messageRepository.buildContextExactMatchQuery(target.contextKeys) : {}),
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

function toInbox(target: InboxTarget | undefined): AgentSetupInbox {
  if (!target) return {};

  const context = toContext(target.contextKeys);

  return {
    subscriberId: target.subscriberId,
    ...(target.origin ? { origin: target.origin } : {}),
    ...(context ? { context } : {}),
    ...(target.theme ? { theme: target.theme } : {}),
  };
}

// A context key is `type:id`, and neither part can have a colon.
function toContext(contextKeys: string[] | undefined): Record<string, string> | undefined {
  const entries = (contextKeys ?? [])
    .map((key) => key.split(':'))
    .filter((parts): parts is [string, string] => parts.length === 2 && Boolean(parts[0]) && Boolean(parts[1]));

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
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
