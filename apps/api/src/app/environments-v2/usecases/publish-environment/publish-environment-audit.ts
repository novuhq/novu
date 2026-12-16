import type { AuditScopedReport } from '@novu/application-generic';
import type { EnvironmentEntity } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import { environmentResource } from '../../../environments-v1/usecases/environment-audit';
import { ISyncResult, publishedIdKey, ResourceTypeEnum, SyncActionEnum } from '../../types/sync.types';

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
 * it changed in the target environment, by type, id there, identifier, name and what happened to it. The list holds up
 * to `MAX_AUDITED_RESOURCES`, beside how many resources the publish changed and how many the list leaves out. The
 * listed resources' ids, and the workflows' identifiers, are kept for the Resource ID filter, so a workflow's history
 * shows the publishes that took it in. A publish that changed nothing records nothing.
 */
export function environmentPublishReport({
  source,
  target,
  results,
  publishedIds,
}: {
  source: Pick<EnvironmentEntity, '_id' | 'name'>;
  target: Pick<EnvironmentEntity, '_id' | 'name'> & { identifier?: string };
  results: ISyncResult[];
  /** Each published resource's id in the target environment, as the sync kept them by `publishedIdKey`. */
  publishedIds: Map<string, string>;
}): AuditScopedReport | undefined {
  const changed = results
    .flatMap((result) => result.successful)
    .filter((entity) => entity.action !== SyncActionEnum.SKIPPED);

  if (changed.length === 0) {
    return undefined;
  }

  const published = changed.slice(0, MAX_AUDITED_RESOURCES).map((entity): PublishedItem => {
    const id = publishedIds.get(publishedIdKey(entity.resourceType, entity.resourceId));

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

/** What finds a published resource in the Resource ID filter: its id, and a workflow's identifier too. */
function searchIdsOf(item: PublishedItem): string[] {
  return [...(item.id ? [item.id] : []), ...(item.type === ResourceTypeEnum.WORKFLOW ? [item.identifier] : [])];
}
