import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditLogService, InstrumentUsecase, PinoLogger, runWithoutAuditRecording } from '@novu/application-generic';
import { BaseRepository, EnvironmentEntity } from '@novu/dal';
import { EnvironmentValidationService } from '../../services';
import { IPublishResult, ISyncContext, ISyncOptions, ISyncResult, ISyncStrategy } from '../../types/sync.types';
import { AgentSyncStrategy } from '../sync-strategies/agent-sync.strategy';
import { partialSyncResultOf } from '../sync-strategies/base/operations/partial-sync-result';
import { LayoutSyncStrategy } from '../sync-strategies/layout-sync.strategy';
import { WorkflowSyncStrategy } from '../sync-strategies/workflow-sync.strategy';
import { PublishEnvironmentCommand } from './publish-environment.command';
import { environmentPublishReport } from './publish-environment-audit';

const PUBLISH_BATCH_SIZE = 100;

@Injectable()
export class PublishEnvironmentUseCase {
  constructor(
    private logger: PinoLogger,
    private environmentValidationService: EnvironmentValidationService,
    private workflowSyncStrategy: WorkflowSyncStrategy,
    private layoutSyncStrategy: LayoutSyncStrategy,
    private agentSyncStrategy: AgentSyncStrategy,
    private auditLogService: AuditLogService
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

      try {
        // One publish: the workflows, layouts and agents it saves in the target record nothing on their own.
        await runWithoutAuditRecording(() => this.executeSync(strategies, syncContext, results));
      } catch (error) {
        // What reached the target before the failure stays there: the publish still records it, with the failure.
        if (!options.dryRun) {
          const partial = error instanceof Error ? partialSyncResultOf(error) : undefined;
          await this.recordPublish(
            command,
            sourceEnvironment,
            targetEnvironment,
            partial ? [...results, partial] : results,
            syncContext
          );
        }

        throw error;
      }

      const summary = this.calculateSummary(results);

      if (!options.dryRun) {
        await this.recordPublish(command, sourceEnvironment, targetEnvironment, results, syncContext);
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

  /** Lists what the publish changed in the target; a publish that changed nothing records nothing. */
  private async recordPublish(
    command: PublishEnvironmentCommand,
    sourceEnvironment: EnvironmentEntity,
    targetEnvironment: EnvironmentEntity,
    results: ISyncResult[],
    syncContext: ISyncContext
  ): Promise<void> {
    await this.auditLogService.record(command.user.organizationId, () =>
      environmentPublishReport({
        source: sourceEnvironment,
        target: targetEnvironment,
        results,
        publishedIds: syncContext.publishedIds ?? new Map(),
      })
    );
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
