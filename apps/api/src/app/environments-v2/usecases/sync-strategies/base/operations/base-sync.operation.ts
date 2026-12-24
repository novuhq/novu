import { capitalize, Instrument, PinoLogger } from '@novu/application-generic';
import {
  IPendingChange,
  IResourceToPublish,
  ISyncContext,
  ISyncResult,
  publishedIdKey,
  ResourceTypeEnum,
  SyncActionEnum,
} from '../../../../types/sync.types';
import { SyncResultBuilder } from '../../builders/sync-result.builder';
import { SKIP_REASONS, SYNC_ACTIONS } from '../../constants/sync.constants';
import { IBaseComparator, IBaseDeleteService, IBaseRepositoryService, IBaseSyncService } from '../interfaces';
import { keepPartialSyncResult } from './partial-sync-result';

interface IResourceSyncDecision<T> {
  resource: T;
  targetResource?: T;
  sync: boolean;
  action: SyncActionEnum.CREATED | SyncActionEnum.UPDATED | SyncActionEnum.SKIPPED;
  reason?: string;
}

export abstract class BaseSyncOperation<T extends { _id: string }> {
  private static readonly COMPARISON_BATCH_SIZE = 5;

  /** Each publish's syncable resources in both environments, fetched once for all of its `pendingChangesFor` checks. */
  private readonly resourcesToCheckByPublish = new WeakMap<ISyncContext, Promise<[T[], T[]]>>();

  constructor(
    protected logger: PinoLogger,
    protected repositoryService: IBaseRepositoryService<T>,
    protected syncService: IBaseSyncService<T>,
    protected deleteService: IBaseDeleteService<T>,
    protected comparator: IBaseComparator<T>
  ) {}

  protected abstract getResourceType(): ResourceTypeEnum;

  protected abstract getResourceName(resource: T): string;

  async getAvailableResourceIds(sourceEnvironmentId: string, organizationId: string): Promise<string[]> {
    const resources = await this.repositoryService.fetchSyncableResources(sourceEnvironmentId, organizationId);

    return resources.map((resource) => this.repositoryService.getResourceIdentifier(resource));
  }

  private getResourceTypeMessage(): string {
    return this.getResourceType().toString().toLowerCase();
  }

  private getStartingSyncMessage(sourceEnvId: string, targetEnvId: string): string {
    return `Starting ${this.getResourceTypeMessage()} sync from environment ${sourceEnvId} to ${targetEnvId}`;
  }

  private getFoundResourcesMessage(count: number): string {
    return `Found ${count} ${this.getResourceTypeMessage()}s to sync`;
  }

  private getDryRunMessage(): string {
    return 'Dry run mode enabled for sync';
  }

  private getSyncCompleteFailedMessage(error: string): string {
    return `${capitalize(this.getResourceTypeMessage())} sync failed: ${error}`;
  }

  private getSyncSuccessMessage(resourceName: string, action: string): string {
    return `${capitalize(this.getResourceTypeMessage())} ${resourceName} sync ${action} successfully`;
  }

  private getSyncSkipMessage(resourceName: string, action: string): string {
    return `${capitalize(this.getResourceTypeMessage())} ${resourceName} sync ${action} skipped`;
  }

  private getSyncFailedMessage(resourceName: string, error: string): string {
    return `${capitalize(this.getResourceTypeMessage())} ${resourceName} sync failed: ${error}`;
  }

  private getDeleteSuccessMessage(resourceName: string): string {
    return `${capitalize(this.getResourceTypeMessage())} ${resourceName} deleted successfully`;
  }

  private getDeleteFailedMessage(resourceName: string, error: string): string {
    return `${capitalize(this.getResourceTypeMessage())} ${resourceName} deletion failed: ${error}`;
  }

  @Instrument()
  async execute(context: ISyncContext): Promise<ISyncResult> {
    this.logger.debug(this.getStartingSyncMessage(context.sourceEnvironmentId, context.targetEnvironmentId));

    const resultBuilder = new SyncResultBuilder(this.getResourceType());

    try {
      let sourceResources = await this.repositoryService.fetchSyncableResources(
        context.sourceEnvironmentId,
        context.user.organizationId
      );

      // Filter resources if selective sync is requested
      if (context.options.resources?.length) {
        sourceResources = this.filterResourcesForSelectiveSync(sourceResources, context.options.resources);
      }

      this.logger.debug(this.getFoundResourcesMessage(sourceResources.length));

      if (context.options.dryRun) {
        this.logger.debug(this.getDryRunMessage());

        sourceResources.forEach((resource) => {
          resultBuilder.addSkipped(
            this.repositoryService.getResourceIdentifier(resource),
            this.getResourceName(resource),
            SKIP_REASONS.DRY_RUN
          );
        });

        return resultBuilder.build();
      }

      await this.syncResources(context, sourceResources, resultBuilder);
      await this.handleDeletedResources(context, sourceResources, resultBuilder);

      return resultBuilder.build();
    } catch (error) {
      this.logger.error(this.getSyncCompleteFailedMessage(error.message));

      // What synced before the failure stays in the target: a publish still names it.
      throw error instanceof Error ? keepPartialSyncResult(error, resultBuilder.build()) : error;
    }
  }

  private filterResourcesForSelectiveSync(sourceResources: T[], resources: IResourceToPublish[]): T[] {
    const currentResourceType = this.getResourceType();
    const resourceIdsToPublish = new Set(
      resources
        .filter((resource) => resource.resourceType === currentResourceType)
        .map((resource) => resource.resourceId)
    );

    if (resourceIdsToPublish.size === 0) {
      return [];
    }

    return sourceResources.filter((resource) => {
      const resourceId = this.repositoryService.getResourceIdentifier(resource);

      return resourceIdsToPublish.has(resourceId);
    });
  }

  private async syncResources(
    context: ISyncContext,
    sourceResources: T[],
    resultBuilder: SyncResultBuilder
  ): Promise<void> {
    let targetResources = await this.repositoryService.fetchSyncableResources(
      context.targetEnvironmentId,
      context.user.organizationId
    );

    // Filter target resources if selective sync is requested
    if (context.options.resources?.length) {
      targetResources = this.filterResourcesForSelectiveSync(targetResources, context.options.resources);
    }

    const targetResourceMap = this.repositoryService.createResourceMap(targetResources);
    const syncDecisions = await this.determineSyncDecisions(context, sourceResources, targetResourceMap);

    for (const decision of syncDecisions) {
      try {
        if (decision.sync) {
          const publishedId = await this.syncService.syncResourceToTarget(context, decision.resource);
          const identifier = this.repositoryService.getResourceIdentifier(decision.resource);

          resultBuilder.addSuccess(identifier, this.getResourceName(decision.resource), decision.action);
          this.rememberPublishedId(context, identifier, publishedId);
          this.logger.debug(this.getSyncSuccessMessage(this.getResourceName(decision.resource), decision.action));
        } else {
          resultBuilder.addSkipped(
            this.repositoryService.getResourceIdentifier(decision.resource),
            this.getResourceName(decision.resource),
            // biome-ignore lint/style/noNonNullAssertion: existing skip reason assertion is outside this change
            decision.reason!
          );
          this.logger.debug(this.getSyncSkipMessage(this.getResourceName(decision.resource), decision.action));
        }
      } catch (error) {
        resultBuilder.addFailure(
          this.repositoryService.getResourceIdentifier(decision.resource),
          this.getResourceName(decision.resource),
          error.message,
          error.stack
        );
        this.logger.error(this.getSyncFailedMessage(this.getResourceName(decision.resource), error.message));
        throw error;
      }
    }
  }

  @Instrument()
  private async determineSyncDecisions(
    context: ISyncContext,
    sourceResources: T[],
    targetResourceMap: Map<string, T>
  ): Promise<IResourceSyncDecision<T>[]> {
    const batches = this.createBatches(sourceResources, BaseSyncOperation.COMPARISON_BATCH_SIZE);
    const syncDecisions: IResourceSyncDecision<T>[] = [];

    this.logger.debug(
      `Determining sync decisions for ${sourceResources.length} resources in ${batches.length} batches of ${BaseSyncOperation.COMPARISON_BATCH_SIZE}`
    );

    for (let i = 0; i < batches.length; i += 1) {
      const batch = batches[i];
      this.logger.debug(`Processing sync decision batch ${i + 1}/${batches.length} with ${batch.length} resources`);

      const batchDecisions = await this.processSyncDecisionBatch(context, batch, targetResourceMap);
      syncDecisions.push(...batchDecisions);
    }

    return syncDecisions;
  }

  @Instrument()
  private async processSyncDecisionBatch(
    context: ISyncContext,
    sourceResources: T[],
    targetResourceMap: Map<string, T>
  ): Promise<IResourceSyncDecision<T>[]> {
    const batchPromises = sourceResources.map(async (resource) => {
      const sourceIdentifier = this.repositoryService.getResourceIdentifier(resource);
      const targetResource = targetResourceMap.get(sourceIdentifier);

      const decision = await this.shouldSyncResource(context, resource, targetResource);

      return {
        resource,
        targetResource,
        sync: decision.sync,
        action: decision.action,
        reason: decision.reason,
      };
    });

    return Promise.all(batchPromises);
  }

  private createBatches<U>(items: U[], batchSize: number): U[][] {
    const batches: U[][] = [];

    for (let i = 0; i < items.length; i += batchSize) {
      batches.push(items.slice(i, i + batchSize));
    }

    return batches;
  }

  private async handleDeletedResources(
    context: ISyncContext,
    sourceResources: T[],
    resultBuilder: SyncResultBuilder
  ): Promise<void> {
    let targetResources = await this.repositoryService.fetchSyncableResources(
      context.targetEnvironmentId,
      context.user.organizationId
    );

    // Filter target resources if selective sync is requested
    if (context.options.resources?.length) {
      targetResources = this.filterResourcesForSelectiveSync(targetResources, context.options.resources);
    }

    const sourceResourceMap = this.repositoryService.createResourceMap(sourceResources);

    for (const targetResource of targetResources) {
      try {
        const targetIdentifier = this.repositoryService.getResourceIdentifier(targetResource);
        if (!sourceResourceMap.has(targetIdentifier)) {
          await this.deleteService.deleteResourceFromTarget(context, targetResource);
          resultBuilder.addSuccess(targetIdentifier, this.getResourceName(targetResource), SYNC_ACTIONS.DELETED);
          this.rememberPublishedId(context, targetIdentifier, targetResource._id);
          this.logger.debug(this.getDeleteSuccessMessage(this.getResourceName(targetResource)));
        }
      } catch (error) {
        resultBuilder.addFailure(
          this.repositoryService.getResourceIdentifier(targetResource),
          this.getResourceName(targetResource),
          error.message,
          error.stack
        );
        this.logger.error(this.getDeleteFailedMessage(this.getResourceName(targetResource), error.message));
      }
    }
  }

  /**
   * What publishing the given resources would change in the target, as the publish itself decides it: those it would
   * create or update. Each is named by its identifier or its id in the source. A publish asks before a workflow copies
   * its layouts and agent along, so its audit event can list the ones that changed.
   */
  async pendingChangesFor(context: ISyncContext, identifiersOrIds: string[]): Promise<IPendingChange[]> {
    const wanted = new Set(identifiersOrIds);
    const [sourceResources, targetResources] = await this.resourcesToCheck(context);
    const asked = sourceResources.filter(
      (resource) =>
        wanted.has(this.repositoryService.getResourceIdentifier(resource)) || wanted.has(String(resource._id))
    );
    const decisions = await this.determineSyncDecisions(
      context,
      asked,
      this.repositoryService.createResourceMap(targetResources)
    );

    return decisions
      .filter((decision) => decision.sync)
      .map((decision) => ({
        resourceType: this.getResourceType(),
        resourceId: this.repositoryService.getResourceIdentifier(decision.resource),
        resourceName: this.getResourceName(decision.resource),
        action: decision.action,
        sourceId: String(decision.resource._id),
      }));
  }

  /** Keeps a published resource's id in the target environment, for the publish's audit event. */
  private rememberPublishedId(context: ISyncContext, identifier: string, publishedId: string | undefined): void {
    if (publishedId) {
      context.publishedIds?.set(publishedIdKey(this.getResourceType(), identifier), String(publishedId));
    }
  }

  /**
   * Both environments' syncable resources, fetched once per publish. A publish checks each part once, before it copies
   * it, and syncs one resource at a time, so the target as fetched for the first check still holds every part a later
   * check asks about.
   */
  private resourcesToCheck(context: ISyncContext): Promise<[T[], T[]]> {
    const fetched = this.resourcesToCheckByPublish.get(context);

    if (fetched) {
      return fetched;
    }

    const fetching = Promise.all([
      this.repositoryService.fetchSyncableResources(context.sourceEnvironmentId, context.user.organizationId),
      this.repositoryService.fetchSyncableResources(context.targetEnvironmentId, context.user.organizationId),
    ]);
    this.resourcesToCheckByPublish.set(context, fetching);
    // A failed fetch is tried again by the next check.
    fetching.catch(() => this.resourcesToCheckByPublish.delete(context));

    return fetching;
  }

  private async shouldSyncResource(
    context: ISyncContext,
    resource: T,
    targetResource?: T
  ): Promise<{
    sync: boolean;
    action: SyncActionEnum.CREATED | SyncActionEnum.UPDATED | SyncActionEnum.SKIPPED;
    reason?: string;
  }> {
    if (!targetResource) {
      return { sync: true, action: SYNC_ACTIONS.CREATED };
    }

    const { resourceChanges, otherDiffs = [] } = await this.comparator.compareResources(
      resource,
      targetResource,
      context.user
    );
    const hasResourceChanges = resourceChanges !== null;
    const hasOtherChanges = otherDiffs.length > 0;

    if (!hasResourceChanges && !hasOtherChanges) {
      return { sync: false, action: SYNC_ACTIONS.SKIPPED, reason: SKIP_REASONS.NO_CHANGES };
    }

    return { sync: true, action: SYNC_ACTIONS.UPDATED };
  }
}
