import { isIP, isIPv4 } from 'node:net';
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
import { AuditEventDBModel, AuditEventEntity, AuditEventSummaryEntity } from './audit-event.entity';
import { AuditEvent } from './audit-event.schema';

/** What the audit log can be narrowed to. Every list is a match on any of its values; empty lists match all. */
export type AuditEventFilters = {
  environmentIds?: string[];
  /**
   * Also organization-wide events: those that happened in no environment and touched none, such as members, roles,
   * organization settings and billing. Alone, only those; with `environmentIds`, those environments' events and these.
   */
  organizationWide?: boolean;
  actions?: AuditActionEnum[];
  sources?: AuditSourceEnum[];
  actorIds?: string[];
  actorTypes?: AuditActorTypeEnum[];
  /**
   * The resource's id, or a workflow's identifier. An event that took the resource in, such as a publish that included
   * the workflow, matches too.
   */
  resourceId?: string;
  /**
   * An IP address, matched exactly, or part of one such as `74.` or `189`, which matches the addresses holding it. An
   * IPv4 address also matches itself written the IPv6 way, `::ffff:1.2.3.4`, as older rows may hold it.
   */
  ip?: string;
  occurredGte?: Date;
  occurredLte?: Date;
};

/** A row's place in the audit log, which is ordered by `occurredAt`, then `_id`, newest first. */
export type AuditEventPosition = { occurredAt: Date; id: string };

export type AuditEventPage = {
  /** Each row without its changes, which the list never shows; `findOne` reads a whole event. */
  events: AuditEventSummaryEntity[];
  /** Whether there are rows older than the page's last one. */
  hasOlder: boolean;
  /** Whether there are rows newer than the page's first one. */
  hasNewer: boolean;
  /** How many rows match the filters, the same on every page. Counting stops at 50,000. */
  totalCount: number;
  /** Whether more rows match than were counted. */
  totalCountCapped: boolean;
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

/**
 * What a list page leaves out of each row: the changes and a run's saves, the bulk of a big update, which only the
 * drawer shows.
 */
const SUMMARY_PROJECTION = { changes: 0, saves: 0 } as const;

/** A row's place in time for "last changed": a run's last save, any other event's own time. */
const LAST_CHANGED_AT = { $ifNull: ['$run.lastSaveAt', '$occurredAt'] };

/** What a save needs to know about the open run of its resource, to join it or end it. */
export type OpenAuditRun = Pick<AuditEventEntity, '_id' | 'actor' | 'source' | 'ip' | 'run'>;

@Injectable()
export class AuditEventRepository extends BaseRepositoryV2<AuditEventDBModel, AuditEventEntity, EnforceEnvOrOrgIds> {
  constructor() {
    super(AuditEvent, AuditEventEntity);
  }

  /**
   * The open run of one workflow or translation in one environment: the row its next save may join, read through the index that
   * keeps it the only one, without its saves.
   */
  async findOpenRun(params: {
    organizationId: string;
    environmentId: string;
    action: AuditActionEnum;
    resourceId: string;
  }): Promise<OpenAuditRun | null> {
    return this.findOne(
      {
        _organizationId: params.organizationId,
        _environmentId: params.environmentId,
        'resource.id': params.resourceId,
        'run.open': true,
        action: params.action,
      },
      ['_id', 'actor', 'source', 'ip', 'run']
    );
  }

  /**
   * The row that holds a save, found by the save's id. A run's row sits at its first save and lasts at most `runMaxMs`,
   * so only rows that began in that window before the save are read, through the index on action and time.
   */
  async findRowOfSave(params: {
    organizationId: string;
    action: AuditActionEnum;
    saveId: string;
    savedAt: Date;
    runMaxMs: number;
  }): Promise<AuditEventEntity | null> {
    // A minute either side covers ids made to the second and clocks that differ a little.
    const slackMs = 60 * 1000;

    return this.findOne(
      {
        _organizationId: params.organizationId,
        action: params.action,
        occurredAt: {
          $gte: new Date(params.savedAt.getTime() - params.runMaxMs - slackMs),
          $lte: new Date(params.savedAt.getTime() + slackMs),
        },
        'saves.id': params.saveId,
      },
      '*'
    );
  }

  /**
   * One page of an organization's audit log, newest first: the rows older than `after`, the rows newer than
   * `before`, or the newest rows when neither is given. A merged update sits at its first save, so it never moves
   * past a cursor. Rows come without their changes and saves, so MongoDB doesn't send them. The total is counted as the
   * other lists count theirs: every row the filters match, whichever page this is.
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

    const [rows, { count: totalCount, hasMore: totalCountCapped }] = await Promise.all([
      this.MongooseModel.find(boundedQuery, SUMMARY_PROJECTION)
        .sort(buildCursorSort(PAGE_KEY, pageSortDirection(true, isBackward)))
        .limit(limit + 1)
        .lean()
        .exec(),
      this.getCountWithLimit(query),
    ]);
    const { pageResults, hasExtraItem } = slicePage(rows, limit, isBackward);

    if (pageResults.length === 0) {
      return { events: [], hasOlder: false, hasNewer: false, totalCount, totalCountCapped };
    }

    const first = pageResults[0];
    const last = pageResults[pageResults.length - 1];
    const hasOlder = isBackward ? await this.hasRowBeyond(query, last, false) : hasExtraItem;
    const hasNewer = isBackward ? hasExtraItem : Boolean(after) && (await this.hasRowBeyond(query, first, true));

    return {
      events: this.mapProjectedEntities(pageResults) as AuditEventSummaryEntity[],
      hasOlder,
      hasNewer,
      totalCount,
      totalCountCapped,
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
  }): Promise<AuditResourceSummaryRow | null> {
    // The value is a resource id or, as the Resource ID filter reads it, a workflow's identifier.
    const candidateIds = await this.resourceIdsFor(params.organizationId, params.resourceId);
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
          lastChangedAt: { $max: LAST_CHANGED_AT },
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
   * first, named as in their latest event there. A person is named by Novu's id. Actors without an id, such as
   * Unknown, are told apart by type and name.
   */
  async findActors(params: {
    organizationId: string;
    environmentIds?: string[];
    /** Also the actors of organization-wide events, as the list's `organizationWide` filter reads them. */
    organizationWide?: boolean;
    occurredGte?: Date;
    occurredLte?: Date;
    limit: number;
  }): Promise<AuditActorRow[]> {
    // Aggregations aren't cast by Mongoose, so ids are matched as ObjectIds here.
    const match: Record<string, unknown> = { _organizationId: this.convertStringToObjectId(params.organizationId) };

    const environmentAlternatives = environmentMatchesOf(
      params.environmentIds?.map((id) => this.convertStringToObjectId(id)),
      params.organizationWide
    );

    if (environmentAlternatives.length > 0) {
      match.$or = environmentAlternatives;
    }

    if (params.occurredGte || params.occurredLte) {
      match.occurredAt = {
        ...(params.occurredGte ? { $gte: params.occurredGte } : {}),
        ...(params.occurredLte ? { $lte: params.occurredLte } : {}),
      };
    }

    const actors: Array<AuditActorRow & { _id: unknown }> = await this.aggregate([
      { $match: match },
      { $sort: { occurredAt: -1, _id: -1 } },
      {
        $group: {
          _id: { type: '$actor.type', key: { $ifNull: ['$actor.id', '$actor.name'] } },
          type: { $first: '$actor.type' },
          id: { $first: '$actor.id' },
          name: { $first: '$actor.name' },
          email: { $first: '$actor.email' },
          keyLast4: { $first: '$actor.keyLast4' },
          lastSeenAt: { $max: LAST_CHANGED_AT },
        },
      },
      { $sort: { lastSeenAt: -1 } },
      { $limit: params.limit },
    ]);

    return actors.map(({ _id, ...actor }) => withoutEmpty(actor));
  }

  /** Every query is scoped to the organization, whatever the filters say. */
  private async buildQuery(
    organizationId: string,
    filters: AuditEventFilters
  ): Promise<FilterQuery<AuditEventDBModel> & EnforceOrgId> {
    const query: FilterQuery<AuditEventDBModel> & EnforceOrgId = { _organizationId: organizationId };
    // Filters that match either of two fields; each becomes one `$or`, and several are combined with `$and`.
    const alternatives: FilterQuery<AuditEventDBModel>[][] = [];

    const environmentAlternatives = environmentMatchesOf(filters.environmentIds, filters.organizationWide);

    if (environmentAlternatives.length > 0) {
      alternatives.push(environmentAlternatives);
    }

    if (filters.actions?.length) {
      query.action = { $in: filters.actions };
    }

    if (filters.sources?.length) {
      query.source = { $in: filters.sources };
    }

    if (filters.actorIds?.length) {
      query['actor.id'] = { $in: filters.actorIds };
    }

    if (filters.actorTypes?.length) {
      query['actor.type'] = { $in: filters.actorTypes };
    }

    if (filters.resourceId) {
      const resourceIds = await this.resourceIdsFor(organizationId, filters.resourceId);

      alternatives.push([{ 'resource.id': { $in: resourceIds } }, { relatedResourceIds: { $in: resourceIds } }]);
    }

    if (filters.ip) {
      query.ip = ipMatchOf(filters.ip);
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

/**
 * What the Environment filter matches: an event that happened in one of the environments, an organization-wide change
 * that touched one of them, such as a variable's value there, and when asked, organization-wide events that happened
 * in no environment and touched none. Each is a branch of one `$or`, read through its own index. Empty matches all.
 */
function environmentMatchesOf<TId>(
  environmentIds: TId[] | undefined,
  organizationWide: boolean | undefined
): FilterQuery<AuditEventDBModel>[] {
  const matches: FilterQuery<AuditEventDBModel>[] = [];

  if (environmentIds?.length) {
    matches.push({ _environmentId: { $in: environmentIds } }, { environmentIds: { $in: environmentIds } });
  }

  if (organizationWide) {
    // `null` matches a field that isn't there: organization-wide events have no environment and touch none.
    matches.push({ _environmentId: null, environmentIds: null });
  }

  return matches;
}

function withoutEmpty<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined && field !== null)) as T;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * An IPv4 address written the IPv6 way, as a dual-stack socket reports it: `::ffff:1.2.3.4`. Rows recorded before
 * addresses were kept plain may hold one.
 */
const IPV4_MAPPED_PREFIX = '::ffff:';

/**
 * What the IP filter matches. A whole address matches only itself: `1.2.3.4` is also part of `11.2.3.45`. An IPv4
 * address matches itself written either way, plain or as `::ffff:1.2.3.4`, both read through the IP index. Part of an
 * address can be anywhere in one, so the IP index can't narrow it; the organization and time range bound what is read.
 */
function ipMatchOf(ip: string): string | { $in: string[] } | { $regex: string } {
  if (isIPv4(ip)) {
    return { $in: [ip, `${IPV4_MAPPED_PREFIX}${ip}`] };
  }

  return isIP(ip) ? ip : { $regex: escapeRegExp(ip) };
}
