import { Injectable } from '@nestjs/common';
import { InstrumentUsecase, PinoLogger, WorkflowRunCountRepository } from '@novu/application-generic';
import { NotificationRepository, SubscriberRepository } from '@novu/dal';
import { WorkflowRunsCountDataPointDto } from '../../dtos/get-charts.response.dto';
import { WorkflowRunStatusDtoEnum } from '../../dtos/shared.dto';
import { BuildWorkflowRunsCountChartCommand } from './build-workflow-runs-count-chart.command';

type NotificationWorkflowStatus = 'processing' | 'completed' | 'error';

function hasGranularFilters(command: BuildWorkflowRunsCountChartCommand): boolean {
  const { workflowIds, subscriberIds, transactionIds, statuses, channels, topicKey } = command;

  return Boolean(
    workflowIds?.length ||
      subscriberIds?.length ||
      transactionIds?.length ||
      statuses?.length ||
      channels?.length ||
      topicKey
  );
}

type NotificationCountQuery = {
  _environmentId: string;
  createdAt: { $gte: string; $lte: string };
  transactionId?: { $in: string[] };
  _templateId?: { $in: string[] };
  _subscriberId?: { $in: string[] };
  channels?: { $in: string[] };
  'topics.topicKey'?: string;
  $and?: Array<{ $or: Array<Record<string, unknown>> }>;
};

/*
 * Same filter shape as NotificationRepository.getFeed, so a filtered chart count matches the activity list.
 */
function buildNotificationCountQuery(input: {
  environmentId: string;
  startDate: Date;
  endDate: Date;
  workflowIds?: string[];
  subscriberIds?: string[];
  transactionIds?: string[];
  statuses?: NotificationWorkflowStatus[];
  channels?: string[];
  topicKey?: string;
}): NotificationCountQuery {
  const query: NotificationCountQuery = {
    _environmentId: input.environmentId,
    createdAt: {
      $gte: input.startDate.toISOString(),
      $lte: input.endDate.toISOString(),
    },
  };

  if (input.transactionIds?.length) {
    query.transactionId = { $in: input.transactionIds };
  }

  if (input.workflowIds?.length) {
    query._templateId = { $in: input.workflowIds };
  }

  if (input.subscriberIds?.length) {
    query._subscriberId = { $in: input.subscriberIds };
  }

  if (input.channels?.length) {
    query.channels = { $in: input.channels };
  }

  if (input.topicKey) {
    query['topics.topicKey'] = input.topicKey;
  }

  if (input.statuses?.length) {
    query.$and = [{ $or: workflowStatusConditions(input.statuses) }];
  }

  return query;
}

/*
 * Notifications only record the first terminal workflow status. Processing means no terminal
 * status has been recorded yet.
 */
function workflowStatusConditions(statuses: NotificationWorkflowStatus[]): Array<Record<string, unknown>> {
  const terminalEvents: string[] = [];
  let includesProcessing = false;

  for (const status of statuses) {
    switch (status) {
      case 'completed':
        terminalEvents.push('workflow_run_status_completed');
        break;
      case 'error':
        terminalEvents.push('workflow_run_status_error');
        break;
      case 'processing':
        includesProcessing = true;
        break;
      default: {
        const unhandled: never = status;
        throw new Error(`Unhandled workflow status: ${unhandled}`);
      }
    }
  }

  const conditions: Array<Record<string, unknown>> = [];

  if (includesProcessing) {
    conditions.push({ lastEmittedWorkflowStatusEvent: { $exists: false } }, { lastEmittedWorkflowStatusEvent: null });
  }

  if (terminalEvents.length > 0) {
    conditions.push({ lastEmittedWorkflowStatusEvent: { $in: terminalEvents } });
  }

  return conditions;
}

function mapWorkflowStatuses(statuses?: WorkflowRunStatusDtoEnum[]): NotificationWorkflowStatus[] | undefined {
  if (!statuses?.length) {
    return undefined;
  }

  return statuses.map((status) => {
    switch (status) {
      case WorkflowRunStatusDtoEnum.PROCESSING:
        return 'processing';
      case WorkflowRunStatusDtoEnum.COMPLETED:
        return 'completed';
      case WorkflowRunStatusDtoEnum.ERROR:
        return 'error';
      default: {
        const unhandled: never = status;

        return unhandled;
      }
    }
  });
}

@Injectable()
export class BuildWorkflowRunsCountChart {
  constructor(
    private workflowRunCountRepository: WorkflowRunCountRepository,
    private notificationRepository: NotificationRepository,
    private subscriberRepository: SubscriberRepository,
    private logger: PinoLogger
  ) {
    this.logger.setContext(BuildWorkflowRunsCountChart.name);
  }

  @InstrumentUsecase()
  async execute(command: BuildWorkflowRunsCountChartCommand): Promise<WorkflowRunsCountDataPointDto> {
    const { environmentId, organizationId, startDate, endDate } = command;

    /*
     * workflow_run_count is only bucketed by environment, organization and date, so a filtered count has to
     * come from somewhere that stores the filter dimensions. Notifications is that store: one document per
     * workflow run, indexed by transaction id, and the same collection the activity list reads.
     */
    if (hasGranularFilters(command)) {
      return this.buildCountFromNotifications(command);
    }

    return this.buildCountFromWorkflowRunCount(startDate, endDate, environmentId, organizationId);
  }

  private async buildCountFromWorkflowRunCount(
    startDate: Date,
    endDate: Date,
    environmentId: string,
    organizationId: string
  ): Promise<WorkflowRunsCountDataPointDto> {
    const count = await this.workflowRunCountRepository.getTotalRunsCount(
      environmentId,
      organizationId,
      startDate,
      endDate
    );

    return { count };
  }

  private async buildCountFromNotifications(
    command: BuildWorkflowRunsCountChartCommand
  ): Promise<WorkflowRunsCountDataPointDto> {
    const {
      environmentId,
      startDate,
      endDate,
      workflowIds,
      subscriberIds,
      transactionIds,
      statuses,
      channels,
      topicKey,
    } = command;

    try {
      let resolvedSubscriberIds: string[] | undefined;

      if (subscriberIds?.length) {
        resolvedSubscriberIds = await this.subscriberRepository.searchSubscribers(environmentId, subscriberIds);

        if (resolvedSubscriberIds.length === 0) {
          return { count: 0 };
        }
      }

      const count = await this.notificationRepository.count(
        buildNotificationCountQuery({
          environmentId,
          startDate,
          endDate,
          workflowIds,
          subscriberIds: resolvedSubscriberIds,
          transactionIds,
          statuses: mapWorkflowStatuses(statuses),
          channels,
          topicKey,
        }),
        undefined,
        'secondaryPreferred'
      );

      return { count };
    } catch (error) {
      this.logger.error(
        {
          error: error.message,
          organizationId: command.organizationId,
          environmentId: command.environmentId,
        },
        'Failed to count workflow runs from notifications'
      );
      throw error;
    }
  }
}
