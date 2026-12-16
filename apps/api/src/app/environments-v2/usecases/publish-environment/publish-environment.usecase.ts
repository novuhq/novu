import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AuditLogService,
  AuditScope,
  InstrumentUsecase,
  PinoLogger,
  runWithoutAuditRecording,
} from '@novu/application-generic';
import { AgentRepository, BaseRepository, EnvironmentEntity, LayoutRepository } from '@novu/dal';
import { UserSessionData } from '@novu/shared';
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
import {
  copiedAlongOf,
  environmentPublishReport,
  pendingChangesOf,
  unlistedChanges,
} from './publish-environment-audit';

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
      // them unchanged: what differed before the publish tells which of them it changed. Read only while recording.
      const pendingBefore = this.mayCopyAlong(options)
        ? await audit?.read(() => this.pendingCopies(sourceEnvironmentId, command.targetEnvironmentId, command.user))
        : [];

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
            pendingBefore,
          });
        }

        throw error;
      }

      const summary = this.calculateSummary(results);

      if (audit) {
        await this.recordPublish(audit, { sourceEnvironment, targetEnvironment, results, syncContext, pendingBefore });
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
      pendingBefore,
    }: {
      sourceEnvironment: EnvironmentEntity;
      targetEnvironment: EnvironmentEntity;
      results: ISyncResult[];
      syncContext: ISyncContext;
      pendingBefore: ISyncedEntity[] | undefined;
    }
  ): Promise<void> {
    await audit.record(async () => {
      const copiedAlong = pendingBefore ? await this.copiedAlong(pendingBefore, results, syncContext) : [];

      return environmentPublishReport({
        source: sourceEnvironment,
        target: targetEnvironment,
        results,
        publishedIds: syncContext.publishedIds ?? new Map(),
        copiedAlong,
      });
    });
  }

  /** Whether the publish takes in workflows, which copy the layouts their emails use and their agent along. */
  private mayCopyAlong(options: ISyncOptions): boolean {
    return (
      !options.resources?.length ||
      options.resources.some((resource) => resource.resourceType === ResourceTypeEnum.WORKFLOW)
    );
  }

  /** The layouts and agents the publish would create or update, by the environments' diff. */
  private async pendingCopies(
    sourceEnvironmentId: string,
    targetEnvironmentId: string,
    user: UserSessionData
  ): Promise<ISyncedEntity[]> {
    const diffs = await Promise.all(
      [this.layoutSyncStrategy, this.agentSyncStrategy].map((strategy) =>
        strategy.diff(sourceEnvironmentId, targetEnvironmentId, user.organizationId, user)
      )
    );

    return pendingChangesOf(diffs.flat());
  }

  /**
   * What a workflow copied along, by its id in the target. It compares the environments again only when a change
   * pending before the publish is missing from the publish's own results.
   */
  private async copiedAlong(
    pendingBefore: ISyncedEntity[],
    results: ISyncResult[],
    context: ISyncContext
  ): Promise<ISyncedEntity[]> {
    if (unlistedChanges(pendingBefore, results).length === 0) {
      return [];
    }

    const pendingAfter = await this.pendingCopies(
      context.sourceEnvironmentId,
      context.targetEnvironmentId,
      context.user
    );
    const copied = copiedAlongOf({ before: pendingBefore, after: pendingAfter, results });

    await this.rememberTargetIds(copied, context);

    return copied;
  }

  /** Keeps each copied resource's id in the target, as the strategies keep those they publish themselves. */
  private async rememberTargetIds(copied: ISyncedEntity[], context: ISyncContext): Promise<void> {
    const identifiersOf = (type: ResourceTypeEnum) =>
      copied.filter((entity) => entity.resourceType === type).map((entity) => entity.resourceId);
    const layouts = identifiersOf(ResourceTypeEnum.LAYOUT);
    const agents = identifiersOf(ResourceTypeEnum.AGENT);
    const inTarget = { _environmentId: context.targetEnvironmentId, _organizationId: context.user.organizationId };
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
