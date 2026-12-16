import type { AuditScopedReport } from '@novu/application-generic';
import type { EnvironmentEntity } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import { environmentResource } from '../../../environments-v1/usecases/environment-audit';
import type { WorkflowPartsListener } from '../../../workflows-v2/usecases/sync-to-environment/sync-to-environment.usecase';
import {
  IPendingChange,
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
  /** Resources the publish copied into the target along with a workflow; see `copiedAlongTracker`. */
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
 * Follows the layouts and agent a publish's workflows copy along, which their own strategies then find unchanged.
 * Before a workflow copies them, it asks what publishing each would change (`ask`, once per part per publish); once
 * they reached the target, it keeps the ones that changed. Only this publish's copies count, and only the parts its
 * workflows take along are compared. A workflow names a part by its identifier or by its id in the source.
 */
export function copiedAlongTracker(
  ask: (type: ResourceTypeEnum, identifiersOrIds: string[]) => Promise<IPendingChange[] | undefined>
): { listener: WorkflowPartsListener; copiedParts: () => ISyncedEntity[] } {
  const asked = new Set<string>();
  const pending = new Map<string, ISyncedEntity>();
  const copied = new Map<string, ISyncedEntity>();

  async function askAbout(type: ResourceTypeEnum, identifiersOrIds: string[]): Promise<void> {
    const fresh = identifiersOrIds.filter((id) => !asked.has(publishedIdKey(type, id)));

    if (fresh.length === 0) {
      return;
    }

    for (const id of fresh) {
      asked.add(publishedIdKey(type, id));
    }

    for (const { sourceId, ...change } of (await ask(type, fresh)) ?? []) {
      for (const id of [change.resourceId, sourceId]) {
        asked.add(publishedIdKey(type, id));
        pending.set(publishedIdKey(type, id), change);
      }
    }
  }

  function keep(type: ResourceTypeEnum, identifiersOrIds: string[]): void {
    for (const id of identifiersOrIds) {
      const change = pending.get(publishedIdKey(type, id));

      if (change) {
        copied.set(keyOf(change), change);
      }
    }
  }

  return {
    listener: {
      beforeCopying: async ({ layouts, agent }) => {
        await Promise.all([
          askAbout(ResourceTypeEnum.LAYOUT, layouts),
          askAbout(ResourceTypeEnum.AGENT, agent ? [agent] : []),
        ]);
      },
      copied: ({ layouts, agent }) => {
        keep(ResourceTypeEnum.LAYOUT, layouts);
        keep(ResourceTypeEnum.AGENT, agent ? [agent] : []);
      },
    },
    copiedParts: () => [...copied.values()],
  };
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
