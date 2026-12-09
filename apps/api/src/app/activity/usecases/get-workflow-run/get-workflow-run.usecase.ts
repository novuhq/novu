import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  PinoLogger,
  QueryBuilder,
  StepRun,
  StepRunRepository,
  Trace,
  TraceLogRepository,
  WorkflowRun,
  WorkflowRunRepository,
} from '@novu/application-generic';
import { JobEntity, JobRepository, NotificationEntity, NotificationRepository } from '@novu/dal';
import { StepTypeEnum } from '@novu/shared';
import { subDays } from 'date-fns';
import { ActivityRetentionService } from '../../../shared/services/activity-retention.service';
import { GetWorkflowRunResponseDto, StepRunDto } from '../../dtos/workflow-run-response.dto';
import {
  mapTraceToExecutionDetailDto,
  mapWorkflowRunStatusToDto,
  toDeliveryLifecycleDetail,
} from '../../shared/mappers';
import { GetWorkflowRunCommand } from './get-workflow-run.command';

const TRACE_AFTER_BUFFER_DAYS = 1;
const EXECUTION_DETAILS_TRACE_LIMIT = 200;

const workflowRunSelectColumns = [
  'workflow_run_id',
  'workflow_id',
  'workflow_name',
  'organization_id',
  'environment_id',
  'subscriber_id',
  'external_subscriber_id',
  'status',
  'trigger_identifier',
  'transaction_id',
  'channels',
  'subscriber_to',
  'payload',
  'control_values',
  'topics',
  'is_digest',
  'digested_workflow_run_id',
  'created_at',
  'updated_at',
  'delivery_lifecycle_status',
  'delivery_lifecycle_detail',
  'severity',
  'critical',
  'context_keys',
] as const;
type WorkflowRunFetchResult = Pick<WorkflowRun, (typeof workflowRunSelectColumns)[number]>;

const stepRunSelectColumns = [
  'step_run_id',
  'step_id',
  'workflow_run_id',
  'subscriber_id',
  'external_subscriber_id',
  'message_id',
  'step_type',
  'step_name',
  'provider_id',
  'status',
  'error_code',
  'error_message',
  'transaction_id',
  'created_at',
  'updated_at',
  'digest',
  'schedule_extensions_count',
] as const;
type StepRunFetchResult = Pick<StepRun, (typeof stepRunSelectColumns)[number]>;

const traceSelectColumns = ['entity_id', 'id', 'status', 'title', 'raw_data', 'created_at', 'event_type'] as const;
type TraceFetchResult = Pick<Trace, (typeof traceSelectColumns)[number]>;

interface IStepRunWithDetails extends StepRunFetchResult {
  executionDetails?: TraceFetchResult[];
}

@Injectable()
export class GetWorkflowRun {
  constructor(
    private workflowRunRepository: WorkflowRunRepository,
    private stepRunRepository: StepRunRepository,
    private traceLogRepository: TraceLogRepository,
    private jobRepository: JobRepository,
    private notificationRepository: NotificationRepository,
    private activityRetentionService: ActivityRetentionService,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: GetWorkflowRunCommand): Promise<GetWorkflowRunResponseDto> {
    this.logger.debug(
      {
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        workflowRunId: command.workflowRunId,
      },
      'Getting workflow run from ClickHouse'
    );

    try {
      const workflowRunQuery = new QueryBuilder<WorkflowRun>({
        environmentId: command.environmentId,
      })
        .whereEquals('workflow_run_id', command.workflowRunId)
        .build();

      const workflowRunResult = await this.workflowRunRepository.findOne({
        where: workflowRunQuery,
        useFinal: true,
        select: workflowRunSelectColumns,
      });

      if (!workflowRunResult.data) {
        throw new NotFoundException('Workflow run not found', {
          cause: `Workflow run with id ${command.workflowRunId} not found`,
        });
      }

      const workflowRun = workflowRunResult.data;

      await this.activityRetentionService.assertWithinRetention({
        organizationId: command.organizationId,
        createdAt: new Date(`${workflowRun.created_at} UTC`),
      });

      const [stepRuns, overrides] = await Promise.all([
        this.getStepRunsForWorkflowRun(command, workflowRun),
        this.getOverrides(workflowRun.transaction_id, command),
      ]);
      const workflowRunDto = this.mapWorkflowRunToDto(workflowRun, stepRuns, overrides, command.includeRawTraces);

      return workflowRunDto;
    } catch (error) {
      // A missing run or one past the plan's retention window is the caller's answer, not a failure.
      if (error instanceof HttpException && error.getStatus() < HttpStatus.INTERNAL_SERVER_ERROR) {
        throw error;
      }

      this.logger.error(
        {
          error: error.message,
          organizationId: command.organizationId,
          environmentId: command.environmentId,
          workflowRunId: command.workflowRunId,
        },
        'Failed to get workflow run'
      );
      throw error;
    }
  }

  /**
   * BACKWARD COMPATIBILITY: This method fetches digest data from Job entities at runtime
   * for step runs that don't have digest data stored in ClickHouse.
   * TODO: Remove this method as part of task nv-6576 once all step runs have digest data stored
   */
  private async getJobDigestDataByTransactionId(
    transactionId: string,
    command: GetWorkflowRunCommand
  ): Promise<Map<string, string | null>> {
    try {
      const jobs: Pick<JobEntity, '_id' | 'step' | 'digest'>[] = await this.jobRepository.find(
        {
          transactionId,
          _environmentId: command.environmentId,
        },
        '_id step digest'
      );

      const digestDataByStepId = new Map<string, string | null>();

      for (const job of jobs) {
        if (job.digest && job.step?.stepId) {
          digestDataByStepId.set(job._id, JSON.stringify(job.digest));
        }
      }

      return digestDataByStepId;
    } catch (error) {
      this.logger.warn(
        {
          error: error.message,
          transactionId,
        },
        'Failed to get job digest data'
      );

      return new Map();
    }
  }

  private async getOverrides(transactionId: string, command: GetWorkflowRunCommand): Promise<Record<string, unknown>> {
    try {
      const notification: Pick<NotificationEntity, 'overrides'> | null = await this.notificationRepository.findOne(
        {
          _id: command.workflowRunId,
          _environmentId: command.environmentId,
        },
        'overrides'
      );

      if (notification?.overrides && Object.keys(notification.overrides).length > 0) {
        return notification.overrides;
      }
    } catch (error) {
      this.logger.warn(
        { error: error.message, workflowRunId: command.workflowRunId },
        'Failed to get notification overrides data'
      );
    }

    return this.getOverridesByTransactionId(transactionId, command);
  }

  /**
   * BACKWARD COMPATIBILITY: runs created before overrides were stored on the
   * notification only carry them on their jobs.
   */
  private async getOverridesByTransactionId(
    transactionId: string,
    command: GetWorkflowRunCommand
  ): Promise<Record<string, unknown>> {
    try {
      const jobs: Pick<JobEntity, 'overrides'>[] = await this.jobRepository.find(
        {
          transactionId,
          _environmentId: command.environmentId,
        },
        'overrides'
      );

      const firstWithOverrides = jobs.find((job) => job.overrides && Object.keys(job.overrides).length > 0);

      return firstWithOverrides?.overrides ?? {};
    } catch (error) {
      this.logger.warn({ error: error.message, transactionId }, 'Failed to get job overrides data');

      return {};
    }
  }

  private async getStepRunsForWorkflowRun(
    command: GetWorkflowRunCommand,
    workflowRun: WorkflowRunFetchResult
  ): Promise<IStepRunWithDetails[]> {
    try {
      const stepRunsQuery = new QueryBuilder<StepRun>({
        environmentId: command.environmentId,
      })
        .whereEquals('transaction_id', workflowRun.transaction_id)
        .whereEquals('workflow_run_id', workflowRun.workflow_run_id)
        .build();

      const stepRunsResult = await this.stepRunRepository.find({
        where: stepRunsQuery,
        orderBy: 'created_at',
        orderDirection: 'ASC',
        useFinal: true,
        select: stepRunSelectColumns,
      });

      if (!stepRunsResult.data || stepRunsResult.data.length === 0) {
        return [];
      }

      const stepRunIds = stepRunsResult.data.map((stepRun) => stepRun.step_run_id);
      const executionDetailsByStepRunId = await this.getExecutionDetailsByEntityId(
        stepRunIds,
        command,
        workflowRun.created_at ? new Date(`${workflowRun.created_at} UTC`) : undefined
      );

      // BACKWARD COMPATIBILITY: Check if any step runs are missing digest data
      // TODO: Remove this logic as part of task nv-6576 once all step runs have digest data stored
      const stepRunsWithoutDigest = stepRunsResult.data.filter(
        (stepRun) => !stepRun.digest && stepRun.step_type === StepTypeEnum.DIGEST
      );
      const digestDataByStepId =
        stepRunsWithoutDigest.length > 0
          ? await this.getJobDigestDataByTransactionId(workflowRun.transaction_id, command)
          : new Map<string, string | null>();

      return stepRunsResult.data.map(
        (stepRun) =>
          ({
            ...stepRun,
            executionDetails: executionDetailsByStepRunId.get(stepRun.step_run_id) || [],
            digest: stepRun.digest ? stepRun.digest : digestDataByStepId.get(stepRun.step_run_id) || null,
          }) satisfies IStepRunWithDetails
      );
    } catch (error) {
      this.logger.warn(
        {
          nv: {
            error: error.message,
            workflowRunId: command.workflowRunId,
            transactionId: workflowRun.transaction_id,
          },
        },
        'Failed to get step runs for workflow run'
      );

      return [];
    }
  }

  private async getExecutionDetailsByEntityId(
    entityIds: string[],
    command: GetWorkflowRunCommand,
    /**
     * Lower bound for the trace `created_at` scan. Should be the parent workflow run's
     * creation time — traces (e.g. message_seen, delivery callbacks) can arrive long
     * after, but never before, the workflow run that produced them. Passing this lets
     * ClickHouse prune partitions and skip granules on the `toDate(created_at)` sort key.
     */
    workflowRunCreatedAt?: Date
  ): Promise<Map<string, TraceFetchResult[]>> {
    if (entityIds.length === 0) {
      return new Map();
    }

    try {
      const traceQueryBuilder = new QueryBuilder<Trace>({
        environmentId: command.environmentId,
      })
        .whereIn('entity_id', entityIds)
        .whereEquals('entity_type', 'step_run')
        .whereEquals('organization_id', command.organizationId);

      if (workflowRunCreatedAt) {
        traceQueryBuilder.whereGreaterThanOrEqual('created_at', subDays(workflowRunCreatedAt, TRACE_AFTER_BUFFER_DAYS));
      }

      const traceResult = await this.traceLogRepository.find({
        where: traceQueryBuilder.build(),
        orderBy: 'created_at',
        orderDirection: 'ASC',
        limit: EXECUTION_DETAILS_TRACE_LIMIT,
        select: traceSelectColumns,
      });

      const executionDetailsByEntityId = new Map<string, TraceFetchResult[]>();

      for (const trace of traceResult.data) {
        if (!executionDetailsByEntityId.has(trace.entity_id)) {
          executionDetailsByEntityId.set(trace.entity_id, []);
        }

        const existingTraces = executionDetailsByEntityId.get(trace.entity_id);
        if (existingTraces) {
          existingTraces.push(trace);
        }
      }

      return executionDetailsByEntityId;
    } catch (error) {
      this.logger.warn(
        {
          error: error.message,
          entityIds,
        },
        'Failed to get execution details from traces'
      );

      return new Map();
    }
  }

  private mapStepRunToDto(stepRun: IStepRunWithDetails, includeRawTraces: boolean): StepRunDto {
    return {
      stepRunId: stepRun.step_run_id,
      stepId: stepRun.step_id,
      stepType: stepRun.step_type,
      providerId: stepRun.provider_id || undefined,
      status: stepRun.status,
      errorCode: stepRun.error_code || undefined,
      errorMessage: stepRun.error_message || undefined,
      createdAt: new Date(stepRun.created_at),
      updatedAt: new Date(stepRun.updated_at),
      digest: stepRun.digest ? JSON.parse(stepRun.digest) : undefined,
      executionDetails: mapTraceToExecutionDetailDto(stepRun.executionDetails || [], includeRawTraces),
      scheduleExtensionsCount: stepRun.schedule_extensions_count,
    };
  }

  private mapWorkflowRunToDto(
    workflowRun: WorkflowRunFetchResult,
    stepRuns: IStepRunWithDetails[],
    overrides: Record<string, unknown>,
    includeRawTraces: boolean
  ): GetWorkflowRunResponseDto {
    return {
      id: workflowRun.workflow_run_id,
      workflowId: workflowRun.workflow_id,
      workflowName: workflowRun.workflow_name,
      organizationId: workflowRun.organization_id,
      environmentId: workflowRun.environment_id,
      internalSubscriberId: workflowRun.subscriber_id,
      subscriberId: workflowRun.external_subscriber_id || undefined,
      status: mapWorkflowRunStatusToDto(workflowRun.status),
      deliveryLifecycleStatus: workflowRun.delivery_lifecycle_status,
      deliveryLifecycleDetail: toDeliveryLifecycleDetail(workflowRun.delivery_lifecycle_detail),
      triggerIdentifier: workflowRun.trigger_identifier,
      transactionId: workflowRun.transaction_id,
      createdAt: new Date(`${workflowRun.created_at} UTC`).toISOString(),
      updatedAt: new Date(`${workflowRun.updated_at} UTC`).toISOString(),
      payload: workflowRun.payload ? JSON.parse(workflowRun.payload) : {},
      steps: stepRuns.map((stepRun) => this.mapStepRunToDto(stepRun, includeRawTraces)),
      severity: workflowRun.severity,
      critical: workflowRun.critical,
      contextKeys: workflowRun.context_keys,
      topics: workflowRun.topics ? JSON.parse(workflowRun.topics) : [],
      digestedWorkflowRunId: workflowRun.digested_workflow_run_id || undefined,
      overrides,
    };
  }
}
