import { isIP } from 'node:net';
import { Injectable } from '@nestjs/common';
import type { AuditActionEnum, AuditActorTypeEnum, AuditSourceEnum, IAuditEventActor } from '@novu/shared';
import { FilterQuery } from 'mongoose';
import { EnforceEnvOrOrgIds, EnforceOrgId } from '../../types';
import { BaseRepositoryV2 } from '../base-repository-v2';
import {
  buildAdjacentPageQuery,
  buildCursorSort,
  buildCursorWalkOr,
  mergeTopLevelOr,
  pageSortDirection,
  slicePage,
} from '../cursor-pagination';
import { AuditEventDBModel, AuditEventEntity } from './audit-event.entity';
import { AuditEvent } from './audit-event.schema';

/** What the audit log can be narrowed to. Every list is a match on any of its values; empty lists match all. */
export type AuditEventFilters = {
  environmentIds?: string[];
  actions?: AuditActionEnum[];
  sources?: AuditSourceEnum[];
  actorIds?: string[];
  actorTypes?: AuditActorTypeEnum[];
  /** The resource's id, or a workflow's identifier. */
  resourceId?: string;
  /**
   * Other ids `resourceId` goes by, matched beside it, such as a person's Clerk or Better Auth id beside Novu's: rows
   * about a member made before Novu had its copy of them name them by that id.
   */
  resourceAliases?: string[];
  /** An IP address, matched exactly, or part of one such as `74.` or `189`, which matches the addresses holding it. */
  ip?: string;
  occurredGte?: Date;
  occurredLte?: Date;
};

/** A row's place in the audit log, which is ordered by `occurredAt`, then `_id`, newest first. */
export type AuditEventPosition = { occurredAt: Date; id: string };

export type AuditEventPage = {
  events: AuditEventEntity[];
  /** Whether there are rows older than the page's last one. */
  hasOlder: boolean;
  /** Whether there are rows newer than the page's first one. */
  hasNewer: boolean;
};

/** Someone who acted in the audit log, named as in their latest event. */
export type AuditActorRow = Pick<IAuditEventActor, 'type' | 'id' | 'name' | 'email' | 'keyLast4'> & {
  lastSeenAt: Date;
};

/** What the log knows about one resource: where its changes were made, when it last changed, and whether it's gone. */
export type AuditResourceSummaryRow = {
  /** Most recently changed first, named as in their latest event there. */
  environments: Array<{ id: string; name?: string }>;
  lastChangedAt: Date;
  /** The action of the newest event about this exact resource id. */
  latestAction: AuditActionEnum;
};

const PAGE_KEY = { sortBy: 'occurredAt', paginateField: '_id' };

@Injectable()
export class AuditEventRepository extends BaseRepositoryV2<AuditEventDBModel, AuditEventEntity, EnforceEnvOrOrgIds> {
  constructor() {
    super(AuditEvent, AuditEventEntity);
  }

  /** The newest event of one action about one resource: the row a save may merge into. */
  async findLatestForResource(params: {
    organizationId: string;
    environmentId?: string;
    action: string;
    resourceId: string;
  }): Promise<AuditEventEntity | null> {
    return this.findOne(
      {
        _organizationId: params.organizationId,
        ...(params.environmentId ? { _environmentId: params.environmentId } : {}),
        action: params.action,
        'resource.id': params.resourceId,
      },
      '*',
      { query: { sort: { occurredAt: -1 } } }
    );
  }

  /**
   * One page of an organization's audit log, newest first: the rows older than `after`, the rows newer than
   * `before`, or the newest rows when neither is given. A merged update sits at its last save.
   */
  async findPage(params: {
    organizationId: string;
    filters?: AuditEventFilters;
    limit: number;
    after?: AuditEventPosition;
    before?: AuditEventPosition;
  }): Promise<AuditEventPage> {
    const { limit, after, before } = params;
    const query = await this.buildQuery(params.organizationId, params.filters ?? {});
    const isBackward = Boolean(before);
    const pageQuery: FilterQuery<AuditEventDBModel> = { ...query };
    const cursorOr = buildCursorWalkOr<AuditEventDBModel>({
      key: PAGE_KEY,
      before: before && this.toCursorPosition(before),
      after: after && this.toCursorPosition(after),
      isDesc: true,
    });

    if (cursorOr) {
      mergeTopLevelOr(pageQuery, cursorOr);
    }

    const cursor = before ?? after;
    const boundedQuery = cursor ? withTimeBound(pageQuery, cursor.occurredAt, isBackward) : pageQuery;

    const rows = await this.MongooseModel.find(boundedQuery)
      .sort(buildCursorSort(PAGE_KEY, pageSortDirection(true, isBackward)))
      .limit(limit + 1)
      .lean()
      .exec();
    const { pageResults, hasExtraItem } = slicePage(rows, limit, isBackward);

    if (pageResults.length === 0) {
      return { events: [], hasOlder: false, hasNewer: false };
    }

    const first = pageResults[0];
    const last = pageResults[pageResults.length - 1];
    const hasOlder = isBackward ? await this.hasRowBeyond(query, last, false) : hasExtraItem;
    const hasNewer = isBackward ? hasExtraItem : Boolean(after) && (await this.hasRowBeyond(query, first, true));

    return {
      events: this.mapProjectedEntities(pageResults) as AuditEventEntity[],
      hasOlder,
      hasNewer,
    };
  }

  /**
   * One resource's changes in an organization's log, summed up: the environments they were made in and the newest
   * one. The resource is named by its id or, as the Resource ID filter reads it, a workflow by its identifier, so both
   * give the same summary. A workflow's changes count across every workflow that had its identifier. `null` when the
   * log has nothing about the resource.
   */
  async summarizeResource(params: {
    organizationId: string;
    resourceId: string;
    /** Other ids the resource goes by, such as a person's Clerk or Better Auth id beside Novu's. */
    aliases?: string[];
  }): Promise<AuditResourceSummaryRow | null> {
    // The value is a resource id or, as the Resource ID filter reads it, a workflow's identifier.
    const candidateIds = [
      ...new Set([...(await this.resourceIdsFor(params.organizationId, params.resourceId)), ...(params.aliases ?? [])]),
    ];
    const latest = await this.findOne(
      { _organizationId: params.organizationId, 'resource.id': { $in: candidateIds } },
      ['action', 'resource'],
      { query: { sort: { occurredAt: -1, _id: -1 } } }
    );

    if (!latest) {
      return null;
    }

    const identifier = latest.resource.type === 'workflow' ? latest.resource.identifier : undefined;
    let resourceIds = candidateIds;

    if (identifier) {
      resourceIds =
        identifier === params.resourceId ? candidateIds : await this.resourceIdsFor(params.organizationId, identifier);
    }

    // Aggregations aren't cast by Mongoose, so ids are matched as ObjectIds here.
    const rows: Array<{ _id: unknown; name?: string; lastChangedAt: Date }> = await this.aggregate([
      {
        $match: {
          _organizationId: this.convertStringToObjectId(params.organizationId),
          'resource.id': { $in: [...new Set([latest.resource.id, ...resourceIds])] },
        },
      },
      { $sort: { occurredAt: -1, _id: -1 } },
      {
        $group: {
          _id: '$_environmentId',
          name: { $first: '$environmentName' },
          lastChangedAt: { $first: '$occurredAt' },
        },
      },
      { $sort: { lastChangedAt: -1 } },
    ]);

    return {
      environments: rows.filter((row) => row._id).map((row) => withoutEmpty({ id: String(row._id), name: row.name })),
      lastChangedAt: rows[0].lastChangedAt,
      latestAction: latest.action,
    };
  }

  /**
   * Everyone who acted in an organization's audit log between `occurredGte` and `occurredLte`, most recently active
   * first, named as in their latest event there. A person's rows are joined by either of their ids: rows recorded
   * before Novu knew them name them by their Clerk id, and rows recorded without it by Novu's id only. Actors without
   * an id, such as Unknown, are told apart by type and name.
   */
  async findActors(params: {
    organizationId: string;
    environmentIds?: string[];
    occurredGte?: Date;
    occurredLte?: Date;
    limit: number;
  }): Promise<AuditActorRow[]> {
    // Aggregations aren't cast by Mongoose, so ids are matched as ObjectIds here.
    const match: Record<string, unknown> = { _organizationId: this.convertStringToObjectId(params.organizationId) };

    if (params.environmentIds?.length) {
      const environmentIds = params.environmentIds.map((id) => this.convertStringToObjectId(id));
      match.$or = [{ _environmentId: { $in: environmentIds } }, { environmentIds: { $in: environmentIds } }];
    }

    if (params.occurredGte || params.occurredLte) {
      match.occurredAt = {
        ...(params.occurredGte ? { $gte: params.occurredGte } : {}),
        ...(params.occurredLte ? { $lte: params.occurredLte } : {}),
      };
    }

    // Each pair of ids the rows name someone by, latest first. Mongo can't join pairs that share either id, so they are
    // joined into people below.
    const groups: ActorGroup[] = await this.aggregate([
      { $match: match },
      { $sort: { occurredAt: -1, _id: -1 } },
      {
        $group: {
          _id: {
            type: '$actor.type',
            key: { $ifNull: ['$actor.id', { $ifNull: ['$actor.externalId', '$actor.name'] }] },
            externalId: '$actor.externalId',
          },
          type: { $first: '$actor.type' },
          id: { $first: '$actor.id' },
          name: { $first: '$actor.name' },
          email: { $first: '$actor.email' },
          keyLast4: { $first: '$actor.keyLast4' },
          lastSeenAt: { $first: '$occurredAt' },
        },
      },
      { $sort: { lastSeenAt: -1 } },
    ]);

    return joinActors(groups).slice(0, params.limit);
  }

  /** Every query is scoped to the organization, whatever the filters say. */
  private async buildQuery(
    organizationId: string,
    filters: AuditEventFilters
  ): Promise<FilterQuery<AuditEventDBModel> & EnforceOrgId> {
    const query: FilterQuery<AuditEventDBModel> & EnforceOrgId = { _organizationId: organizationId };
    // Filters that match either of two fields; each becomes one `$or`, and several are combined with `$and`.
    const alternatives: FilterQuery<AuditEventDBModel>[][] = [];

    if (filters.environmentIds?.length) {
      // An organization-wide change is found by the environments it touched too.
      alternatives.push([
        { _environmentId: { $in: filters.environmentIds } },
        { environmentIds: { $in: filters.environmentIds } },
      ]);
    }

    if (filters.actions?.length) {
      query.action = { $in: filters.actions };
    }

    if (filters.sources?.length) {
      query.source = { $in: filters.sources };
    }

    if (filters.actorIds?.length) {
      const actorIds = await this.actorIdsFor(organizationId, filters.actorIds);
      alternatives.push([{ 'actor.id': { $in: actorIds } }, { 'actor.externalId': { $in: actorIds } }]);
    }

    if (filters.actorTypes?.length) {
      query['actor.type'] = { $in: filters.actorTypes };
    }

    if (filters.resourceId) {
      const resourceIds = await this.resourceIdsFor(organizationId, filters.resourceId);

      query['resource.id'] = { $in: [...new Set([...resourceIds, ...(filters.resourceAliases ?? [])])] };
    }

    if (filters.ip) {
      // A whole address matches only itself: `1.2.3.4` is also part of `11.2.3.45`. Part of one can be anywhere in it,
      // so the IP index can't narrow it; the organization and time range bound what is read.
      query.ip = isIP(filters.ip) ? filters.ip : { $regex: escapeRegExp(filters.ip) };
    }

    if (filters.occurredGte || filters.occurredLte) {
      query.occurredAt = {
        ...(filters.occurredGte ? { $gte: filters.occurredGte } : {}),
        ...(filters.occurredLte ? { $lte: filters.occurredLte } : {}),
      };
    }

    if (alternatives.length === 1) {
      query.$or = alternatives[0];
    } else if (alternatives.length > 1) {
      query.$and = alternatives.map((alternative) => ({ $or: alternative }));
    }

    return query;
  }

  /**
   * The actor ids an Actor filter matches: the ids asked for, the Clerk ids those actors' rows carry beside them, and
   * the Novu ids the rows carry beside those Clerk ids. A member Clerk reports before Novu has their user id is recorded
   * by their Clerk id, and rows recorded without it by Novu's id only, so either id finds all of them.
   */
  private async actorIdsFor(organizationId: string, ids: string[]): Promise<string[]> {
    // Each is read from an index of both ids, which holds an actor's few distinct pairs, so a member's history isn't
    // read here. Rows without the other id come back as null.
    const [externalIds, novuIds]: Array<Array<string | null>> = await Promise.all([
      this.MongooseModel.distinct('actor.externalId', { _organizationId: organizationId, 'actor.id': { $in: ids } }),
      this.MongooseModel.distinct('actor.id', { _organizationId: organizationId, 'actor.externalId': { $in: ids } }),
    ]);

    return [...new Set([...ids, ...[...externalIds, ...novuIds].filter((id): id is string => Boolean(id))])];
  }

  /**
   * The resource ids a Resource ID filter matches: the value itself, and for a workflow identifier the ids of every
   * workflow that had it, since a deleted workflow's identifier can come back on a new one.
   */
  private async resourceIdsFor(organizationId: string, value: string): Promise<string[]> {
    const workflowIds: string[] = await this.MongooseModel.distinct('resource.id', {
      _organizationId: organizationId,
      'resource.identifier': value,
      'resource.type': 'workflow',
    });

    return [...new Set([value, ...workflowIds])];
  }

  private async hasRowBeyond(
    query: FilterQuery<AuditEventDBModel>,
    boundaryItem: { occurredAt: Date },
    towardsNewer: boolean
  ): Promise<boolean> {
    const row = await this.MongooseModel.findOne(
      withTimeBound(
        buildAdjacentPageQuery({ query, key: PAGE_KEY, boundaryItem, towardsGreater: towardsNewer }),
        boundaryItem.occurredAt,
        towardsNewer
      ),
      { _id: 1 }
    )
      .lean()
      .exec();

    return Boolean(row);
  }

  /** The cursor helpers take the time as an ISO string, which Mongoose casts back to a date for `occurredAt`. */
  private toCursorPosition(position: AuditEventPosition) {
    return { sortBy: position.occurredAt.toISOString(), paginateField: this.convertStringToObjectId(position.id) };
  }
}

/**
 * A cursor reaches a query as `$or: [older than its time, at its time with a smaller id]` (or newer), which Mongo can't
 * use to bound an index scan: it would read every row from the newest one, and a few pages in it sorts them in memory.
 * The same time as a plain bound beside it lets the scan start at the cursor. It is inclusive, since rows at the
 * cursor's time are told apart by their id, and it sits under `$and`, so a date range on `occurredAt` stays as it is.
 */
function withTimeBound(
  query: FilterQuery<AuditEventDBModel>,
  occurredAt: Date,
  towardsNewer: boolean
): FilterQuery<AuditEventDBModel> {
  const bound = towardsNewer ? { $gte: occurredAt } : { $lte: occurredAt };

  return { ...query, $and: [...(query.$and ?? []), { occurredAt: bound }] };
}

type ActorGroup = AuditActorRow & { _id: { type: string; key?: string; externalId?: string } };

/**
 * The actors the groups name, most recently active first, each named as in its latest group. Groups that share a Clerk
 * id are one person, and so is a group with Novu's id only and the groups that carry that id beside a Clerk id.
 */
function joinActors(groups: ActorGroup[]): AuditActorRow[] {
  const externalIdOf = new Map<string, string>();

  for (const { _id } of groups) {
    const idKey = `${_id.type}:${_id.key}`;

    if (_id.externalId && !externalIdOf.has(idKey)) {
      externalIdOf.set(idKey, _id.externalId);
    }
  }

  const actors = new Map<string, AuditActorRow>();

  for (const { _id, ...actor } of groups) {
    const externalId = _id.externalId ?? externalIdOf.get(`${_id.type}:${_id.key}`);
    const key = externalId ? `${_id.type}:external:${externalId}` : `${_id.type}:${_id.key}`;

    if (!actors.has(key)) {
      actors.set(key, withoutEmpty(actor));
    }
  }

  return [...actors.values()];
}

function withoutEmpty<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined && field !== null)) as T;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
