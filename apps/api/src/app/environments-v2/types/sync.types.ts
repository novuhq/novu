import { ClientSession } from '@novu/dal';
import { UserSessionData } from '@novu/shared';
import type { WorkflowPartsListener } from '../../workflows-v2/usecases/sync-to-environment/sync-to-environment.usecase';

export enum ResourceTypeEnum {
  WORKFLOW = 'workflow',
  STEP = 'step',
  LOCALIZATION_GROUP = 'localization_group',
  LAYOUT = 'layout',
  AGENT = 'agent',
}

export enum DependencyReasonEnum {
  LAYOUT_REQUIRED_FOR_WORKFLOW = 'LAYOUT_REQUIRED_FOR_WORKFLOW',
  LAYOUT_EXISTS_IN_TARGET = 'LAYOUT_EXISTS_IN_TARGET',
  AGENT_REQUIRED_FOR_WORKFLOW = 'AGENT_REQUIRED_FOR_WORKFLOW',
  AGENT_EXISTS_IN_TARGET = 'AGENT_EXISTS_IN_TARGET',
}

export enum SyncActionEnum {
  CREATED = 'created',
  UPDATED = 'updated',
  SKIPPED = 'skipped',
  DELETED = 'deleted',
}

export interface IResourceDependency {
  resourceType: ResourceTypeEnum;
  resourceId: string;
  resourceName: string;
  isBlocking: boolean;
  reason: DependencyReasonEnum;
}

export interface IResourceToPublish {
  resourceType: ResourceTypeEnum;
  resourceId: string;
}

export interface ISyncOptions {
  dryRun?: boolean;
  batchSize?: number;
  resources?: IResourceToPublish[];
}

export interface ISyncContext {
  sourceEnvironmentId: string;
  targetEnvironmentId: string;
  user: UserSessionData;
  options: ISyncOptions;
  session?: ClientSession | null;
  /**
   * When given, told about the layouts and agent each workflow copies along, before and after it copies them, so the
   * publish's audit event can list the ones that changed.
   */
  workflowParts?: WorkflowPartsListener;
  /**
   * When given, filled as resources are published: each one's id in the target environment, keyed by
   * `publishedIdKey`. The sync result names resources only by identifier; the audit log names them by id too.
   */
  publishedIds?: Map<string, string>;
}

/** The key `ISyncContext.publishedIds` keeps a published resource's id under: its type and identifier. */
export function publishedIdKey(resourceType: ResourceTypeEnum, identifier: string): string {
  return `${resourceType}:${identifier}`;
}

/** A resource a publish would create or update, with its id in the environment it is published from. */
export interface IPendingChange extends ISyncedEntity {
  sourceId: string;
}

export interface ISyncedEntity {
  resourceType: ResourceTypeEnum;
  resourceId: string;
  resourceName: string;
  action: SyncActionEnum;
}

export interface IFailedEntity {
  resourceType: ResourceTypeEnum;
  resourceId: string;
  resourceName: string;
  error: string;
  stack?: string;
}

export interface ISkippedEntity {
  resourceType: ResourceTypeEnum;
  resourceId: string;
  resourceName: string;
  reason: string;
}

export interface ISyncResult {
  resourceType: ResourceTypeEnum;
  successful: ISyncedEntity[];
  failed: IFailedEntity[];
  skipped: ISkippedEntity[];
  totalProcessed: number;
}

export interface IPublishResult {
  results: ISyncResult[];
  summary: {
    resources: number;
    successful: number;
    failed: number;
    skipped: number;
  };
}

export enum DiffActionEnum {
  ADDED = 'added',
  MODIFIED = 'modified',
  DELETED = 'deleted',
  UNCHANGED = 'unchanged',
  MOVED = 'moved',
}

export interface IUserInfo {
  _id: string;
  firstName: string;
  lastName?: string | null;
  externalId?: string;
  /** Present when the user has no name, so the publish UI can still show who edited. */
  email?: string | null;
}

export interface IResourceInfo {
  id: string | null;
  name: string | null;
  updatedBy?: IUserInfo | null;
  updatedAt?: string | null;
}

export interface IResourceDiff {
  sourceResource?: IResourceInfo | null;
  targetResource?: IResourceInfo | null;
  resourceType: ResourceTypeEnum;
  action: DiffActionEnum;
  diffs?: {
    // biome-ignore lint/suspicious/noExplicitAny: a field snapshot is arbitrary workflow JSON
    // biome-ignore lint/plugin: a field snapshot is arbitrary workflow JSON
    previous: Record<string, any> | null;
    // biome-ignore lint/suspicious/noExplicitAny: a field snapshot is arbitrary workflow JSON
    // biome-ignore lint/plugin: a field snapshot is arbitrary workflow JSON
    new: Record<string, any> | null;
  };
  // Step-specific fields
  stepType?: string;
  previousIndex?: number;
  newIndex?: number;
}

export interface IDiffResult {
  resourceType: ResourceTypeEnum;
  sourceResource?: IResourceInfo | null;
  targetResource?: IResourceInfo | null;
  changes: IResourceDiff[];
  summary: {
    added: number;
    modified: number;
    deleted: number;
    unchanged: number;
  };
  dependencies?: IResourceDependency[];
}

export interface IEnvironmentDiffResult {
  sourceEnvironmentId: string;
  targetEnvironmentId: string;
  resources: IDiffResult[];
  summary: {
    totalEntities: number;
    totalChanges: number;
    hasChanges: boolean;
  };
}

export interface ISyncStrategy {
  getResourceType(): ResourceTypeEnum;
  execute(context: ISyncContext): Promise<ISyncResult>;
  diff(
    sourceEnvId: string,
    targetEnvId: string,
    organizationId: string,
    userContext: UserSessionData
  ): Promise<IDiffResult[]>;
  getAvailableResourceIds(sourceEnvironmentId: string, organizationId: string): Promise<string[]>;
}

export interface ISyncProgress {
  resourceType: ResourceTypeEnum;
  total: number;
  processed: number;
  failed: number;
  currentEntity?: string;
  estimatedTimeRemaining?: number;
}
