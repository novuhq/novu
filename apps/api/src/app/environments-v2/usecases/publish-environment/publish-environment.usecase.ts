import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AuditLogService,
  AuditScope,
  InstrumentUsecase,
  PinoLogger,
  runWithoutAuditRecording,
} from '@novu/application-generic';
import { AgentRepository, BaseRepository, EnvironmentEntity, LayoutRepository } from '@novu/dal';
import { EnvironmentValidationService } from '../../services';
import {
  IPublishResult,
  ISyncContext,
  ISyncedEntity,
  ISyncOptions,
  ISyncResult,
  ISyncStrategy,
  publishedIdKey,
  ResourceTypeEnum,
} from '../../types/sync.types';
import { AgentSyncStrategy } from '../sync-strategies/agent-sync.strategy';
import { partialSyncResultOf } from '../sync-strategies/base/operations/partial-sync-result';
import { LayoutSyncStrategy } from '../sync-strategies/layout-sync.strategy';
import { WorkflowSyncStrategy } from '../sync-strategies/workflow-sync.strategy';
import { PublishEnvironmentCommand } from './publish-environment.command';
import { copiedAlongTracker, environmentPublishReport } from './publish-environment-audit';

const PUBLISH_BATCH_SIZE = 100;

@Injectable()
export class PublishEnvironmentUseCase {
  constructor(
    private logger: PinoLogger,
    private environmentValidationService: EnvironmentValidationService,
    private workflowSyncStrategy: WorkflowSyncStrategy,
    private layoutSyncStrategy: LayoutSyncStrategy,
    private agentSyncStrategy: AgentSyncStrategy,
    private auditLogService: AuditLogService,
    private layoutRepository: LayoutRepository,
    private agentRepository: AgentRepository
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute(command: PublishEnvironmentCommand): Promise<IPublishResult> {
    try {
      if (!BaseRepository.isInternalId(command.targetEnvironmentId)) {
        throw new BadRequestException('Invalid environment ID format');
      }

      const sourceEnvironmentId =
        command.sourceEnvironmentId ||
        (await this.environmentValidationService.getDevelopmentEnvironmentId(command.user.organizationId));

      const { sourceEnvironment, targetEnvironment } = await this.environmentValidationService.validateEnvironments({
        sourceEnvironmentId,
        targetEnvironmentId: command.targetEnvironmentId,
        user: command.user,
      });

      const options: ISyncOptions = {
        dryRun: command.dryRun || false,
        batchSize: PUBLISH_BATCH_SIZE,
        resources: command.resources,
      };

      const syncContext: ISyncContext = {
        sourceEnvironmentId,
        targetEnvironmentId: command.targetEnvironmentId,
        user: command.user,
        options,
        publishedIds: new Map(),
      };

      this.logger.info(`Starting environment publish from ${sourceEnvironmentId} to ${command.targetEnvironmentId}`);

      const strategies = [this.workflowSyncStrategy, this.layoutSyncStrategy, this.agentSyncStrategy];
      const results: ISyncResult[] = [];
      const audit = options.dryRun
        ? undefined
        : await this.auditLogService.forOrganization(command.user.organizationId);
      // A workflow copies the layouts its emails use and its agent before their own strategies run, which then find
      // them unchanged: while recording, the tracker asks about each before it is copied, so the event lists the ones
      // that changed.
      const tracker = audit?.isRecording ? this.copiedAlongTrackerFor(audit, syncContext) : undefined;
      syncContext.workflowParts = tracker?.listener;

      try {
        // One publish: the workflows, layouts and agents it saves in the target record nothing on their own.
        await runWithoutAuditRecording(() => this.executeSync(strategies, syncContext, results));
      } catch (error) {
        // What reached the target before the failure stays there: the publish still records it, with the failure.
        if (audit) {
          const partial = error instanceof Error ? partialSyncResultOf(error) : undefined;
          await this.recordPublish(audit, {
            sourceEnvironment,
            targetEnvironment,
            results: partial ? [...results, partial] : results,
            syncContext,
            copiedAlong: tracker?.copiedParts() ?? [],
          });
        }

        throw error;
      }

      const summary = this.calculateSummary(results);

      if (audit) {
        await this.recordPublish(audit, {
          sourceEnvironment,
          targetEnvironment,
          results,
          syncContext,
          copiedAlong: tracker?.copiedParts() ?? [],
        });
      }

      this.logger.info(
        `Environment publish completed. Processed: ${summary.resources}, ` +
          `Successful: ${summary.successful}, Failed: ${summary.failed}, ` +
          `Skipped: ${summary.skipped}`
      );

      return {
        results,
        summary,
      };
    } catch (error) {
      this.logger.error(`Environment publish failed: ${error.message}`);
      throw error;
    }
  }

  /** Runs each strategy in turn, adding its result to `results` as soon as it finishes. */
  private async executeSync(strategies: ISyncStrategy[], context: ISyncContext, results: ISyncResult[]): Promise<void> {
    if (context.options.dryRun) {
      // For dry runs, we don't need transactions
      for (const strategy of strategies) {
        const result = await strategy.execute(context);
        results.push(result);
      }
    } else {
      // For actual sync, use transactions for atomicity
      for (const strategy of strategies) {
        const result = await strategy.execute(context);

        results.push(result);
      }
    }
  }

  /**
   * Lists what the publish changed in the target, with the layouts and agent a workflow copied along; a publish that
   * changed nothing records nothing.
   */
  private async recordPublish(
    audit: AuditScope,
    {
      sourceEnvironment,
      targetEnvironment,
      results,
      syncContext,
      copiedAlong,
    }: {
      sourceEnvironment: EnvironmentEntity;
      targetEnvironment: EnvironmentEntity;
      results: ISyncResult[];
      syncContext: ISyncContext;
      copiedAlong: ISyncedEntity[];
    }
  ): Promise<void> {
    await audit.record(async () => {
      await this.rememberTargetIds(copiedAlong, syncContext);

      return environmentPublishReport({
        source: sourceEnvironment,
        target: targetEnvironment,
        results,
        publishedIds: syncContext.publishedIds ?? new Map(),
        copiedAlong,
      });
    });
  }

  /**
   * Follows the layouts and agent the workflows copy along: before each copy, it asks the layout or agent strategy what
   * publishing that part would change. The checks run only while recording and never stop the publish. A failed one
   * leaves that part out of the event, which still lists everything else the publish changed.
   */
  private copiedAlongTrackerFor(audit: AuditScope, context: ISyncContext) {
    return copiedAlongTracker((type, identifiersOrIds) =>
      audit.read(async () => {
        try {
          return await (type === ResourceTypeEnum.AGENT
            ? this.agentSyncStrategy
            : this.layoutSyncStrategy
          ).pendingChangesFor(context, identifiersOrIds);
        } catch (error) {
          this.logger.warn(
            { err: error, auditLogRecordingFailed: true, organizationId: context.user.organizationId },
            'Could not check what a copied-along part changes; the publish event leaves it out'
          );

          return undefined;
        }
      })
    );
  }

  /**
   * Keeps each copied resource's id in the target, as the strategies keep those they publish themselves. A failed lookup
   * leaves the ids out: the event still lists those resources, by their identifiers.
   */
  private async rememberTargetIds(copied: ISyncedEntity[], context: ISyncContext): Promise<void> {
    const identifiersOf = (type: ResourceTypeEnum) =>
      copied.filter((entity) => entity.resourceType === type).map((entity) => entity.resourceId);
    const layouts = identifiersOf(ResourceTypeEnum.LAYOUT);
    const agents = identifiersOf(ResourceTypeEnum.AGENT);
    const inTarget = { _environmentId: context.targetEnvironmentId, _organizationId: context.user.organizationId };

    try {
      const [targetLayouts, targetAgents] = await Promise.all([
        layouts.length > 0
          ? this.layoutRepository.find({ ...inTarget, identifier: { $in: layouts } }, '_id identifier')
          : [],
        agents.length > 0
          ? this.agentRepository.find({ ...inTarget, identifier: { $in: agents } }, ['_id', 'identifier'])
          : [],
      ]);

      for (const layout of targetLayouts) {
        context.publishedIds?.set(publishedIdKey(ResourceTypeEnum.LAYOUT, layout.identifier), String(layout._id));
      }

      for (const agent of targetAgents) {
        context.publishedIds?.set(publishedIdKey(ResourceTypeEnum.AGENT, agent.identifier), String(agent._id));
      }
    } catch (error) {
      this.logger.warn(
        { err: error, auditLogRecordingFailed: true, organizationId: context.user.organizationId },
        'Could not look up the copied-along parts in the target; the publish event lists them without ids'
      );
    }
  }

  private calculateSummary(results: ISyncResult[]) {
    const summary = {
      resources: 0,
      successful: 0,
      failed: 0,
      skipped: 0,
    };

    for (const result of results) {
      summary.resources += result.totalProcessed;
      summary.successful += result.successful.length;
      summary.failed += result.failed.length;
      summary.skipped += result.skipped.length;
    }

    return summary;
  }
}
