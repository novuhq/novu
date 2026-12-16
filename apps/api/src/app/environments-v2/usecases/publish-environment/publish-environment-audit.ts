import type { AuditScopedReport } from '@novu/application-generic';
import type { EnvironmentEntity } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import { environmentResource } from '../../../environments-v1/usecases/environment-audit';
import {
  IDiffResult,
  ISyncedEntity,
  ISyncResult,
  publishedIdKey,
  ResourceTypeEnum,
  SyncActionEnum,
} from '../../types/sync.types';

/** How many published resources an audit event lists; the rest are counted. */
export const MAX_AUDITED_RESOURCES = 100;

/** One resource a publish changed in the target environment, as its audit event lists it. */
export type PublishedItem = {
  /** The audit log's type for it: `workflow`, `layout` or `agent`. */
  type: ResourceTypeEnum;
  /** Its id in the target environment. */
  id?: string;
  identifier: string;
  name: string;
  action: SyncActionEnum;
};

/**
 * The `environment.published` event of a publish: the environment it published from, by id and name, and each resource
 * it changed in the target environment, by type, id there, identifier, name and what happened to it. That includes the
 * layouts and agent a workflow copied along (`copiedAlong`), which their own strategies then found unchanged. The list
 * holds up to `MAX_AUDITED_RESOURCES`, beside how many resources the publish changed and how many the list leaves out.
 * The listed resources' ids, and the workflows' identifiers, are kept for the Resource ID filter, so a workflow's
 * history shows the publishes that took it in. A publish that changed nothing records nothing.
 */
export function environmentPublishReport({
  source,
  target,
  results,
  publishedIds,
  copiedAlong = [],
}: {
  source: Pick<EnvironmentEntity, '_id' | 'name'>;
  target: Pick<EnvironmentEntity, '_id' | 'name'> & { identifier?: string };
  results: ISyncResult[];
  /** Each published resource's id in the target environment, as the sync kept them by `publishedIdKey`. */
  publishedIds: Map<string, string>;
  /** Resources the publish copied into the target along with a workflow; see `copiedAlongOf`. */
  copiedAlong?: ISyncedEntity[];
}): AuditScopedReport | undefined {
  const changed = withCopiedAlong(listedChangesOf(results), copiedAlong, results);

  if (changed.length === 0) {
    return undefined;
  }

  const published = changed.slice(0, MAX_AUDITED_RESOURCES).map((entity): PublishedItem => {
    const id = publishedIds.get(keyOf(entity));

    return {
      type: entity.resourceType,
      ...(id ? { id } : {}),
      identifier: entity.resourceId,
      name: entity.resourceName,
      action: entity.action,
    };
  });
  const failed = results.reduce((count, result) => count + result.failed.length, 0);

  return {
    action: AuditActionEnum.ENVIRONMENT_PUBLISHED,
    environmentId: target._id,
    resource: environmentResource(target),
    relatedResourceIds: [...new Set(published.flatMap(searchIdsOf))],
    details: {
      fromEnvironment: { id: source._id, name: source.name },
      published,
      publishedCount: changed.length,
      ...(changed.length > published.length ? { moreCount: changed.length - published.length } : {}),
      ...(failed > 0 ? { failed } : {}),
    },
  };
}

/**
 * The resources an environments' diff says a publish would create or update, before it starts. A deleted resource
 * has no source, so none is listed.
 */
export function pendingChangesOf(diffs: IDiffResult[]): ISyncedEntity[] {
  return diffs.flatMap((diff) => {
    const identifier = diff.sourceResource?.id;

    if (!identifier || (diff.summary.added === 0 && diff.summary.modified === 0)) {
      return [];
    }

    return [
      {
        resourceType: diff.resourceType,
        resourceId: identifier,
        resourceName: diff.sourceResource?.name || identifier,
        action: diff.targetResource ? SyncActionEnum.UPDATED : SyncActionEnum.CREATED,
      },
    ];
  });
}

/** The changes in `pending` that the publish's own results don't list. */
export function unlistedChanges(pending: ISyncedEntity[], results: ISyncResult[]): ISyncedEntity[] {
  const listed = new Set(listedChangesOf(results).map(keyOf));

  return pending.filter((entity) => !listed.has(keyOf(entity)));
}

/**
 * What a publish copied into the target along with a workflow: changes pending before it that its results don't list
 * and that no longer differ after it. A workflow copies the layouts its emails use and its agent before their own
 * strategies run, which then find them unchanged; a publish of the workflow alone copies them as well.
 */
export function copiedAlongOf({
  before,
  after,
  results,
}: {
  before: ISyncedEntity[];
  after: ISyncedEntity[];
  results: ISyncResult[];
}): ISyncedEntity[] {
  const stillPending = new Set(after.map(keyOf));

  return unlistedChanges(before, results).filter((entity) => !stillPending.has(keyOf(entity)));
}

/** The resources the publish's own strategies created, updated or deleted. */
function listedChangesOf(results: ISyncResult[]): ISyncedEntity[] {
  return results.flatMap((result) => result.successful).filter((entity) => entity.action !== SyncActionEnum.SKIPPED);
}

/** The listed changes, then those copied along that they don't list, each kept with its type in the strategies' order. */
function withCopiedAlong(
  listed: ISyncedEntity[],
  copiedAlong: ISyncedEntity[],
  results: ISyncResult[]
): ISyncedEntity[] {
  const listedKeys = new Set(listed.map(keyOf));
  const order = results.map((result) => result.resourceType);
  const rank = (entity: ISyncedEntity) => {
    const index = order.indexOf(entity.resourceType);

    return index === -1 ? order.length : index;
  };

  return [...listed, ...copiedAlong.filter((entity) => !listedKeys.has(keyOf(entity)))].sort(
    (first, second) => rank(first) - rank(second)
  );
}

function keyOf(entity: ISyncedEntity): string {
  return publishedIdKey(entity.resourceType, entity.resourceId);
}

/** What finds a published resource in the Resource ID filter: its id, and a workflow's identifier too. */
function searchIdsOf(item: PublishedItem): string[] {
  return [...(item.id ? [item.id] : []), ...(item.type === ResourceTypeEnum.WORKFLOW ? [item.identifier] : [])];
}
