import '../../src/config';

import { DalService, type mongoose, ORGANIZATION_EXTERNAL_ID_PARTIAL_FILTER, Types } from '@novu/dal';
import { ApiServiceLevelEnum } from '@novu/shared';
import { writeJsonBackup } from '../../admin/make-json-backup';

type Db = mongoose.mongo.Db;
type Collection = mongoose.mongo.Collection;
type AnyBulkWriteOperation = mongoose.mongo.AnyBulkWriteOperation;
type Document = mongoose.mongo.Document;

/**
 * Removes the extra Novu organizations made for one sign-in organization (`externalId`).
 *
 * A new Clerk organization's first requests made its Novu organization with an upsert on `externalId`, which had no
 * unique index, so requests that arrived together each inserted a copy, and each copy got its own Development and
 * Production environments, API keys, integrations and layouts. Each request then wrote its copy's id to the Clerk
 * organization's `externalOrgId`: the last write stayed, and every dashboard session since uses that copy. This keeps
 * it. When Clerk names none of the copies (the Clerk organization is gone, or names an id this database doesn't have),
 * it keeps the oldest copy in use, else the oldest.
 *
 * A copy is in use when it holds something an organization doesn't start with (workflows, subscribers, topics,
 * integrations of its own, notifications, more environments) or is on a paid plan. Of the other copies:
 * - A copy not in use is deleted, its document only, as deleting an organization in the dashboard does (which also
 *   closes its Stripe customer; this doesn't). Its environments, their API keys and what else they started with
 *   (Novu's integrations, layouts, notification groups) stay behind, as they do after a dashboard deletion.
 * - A copy in use is retired, with nothing moved out of it: its environments and what is in them stay, and its API keys
 *   keep working. Moving its environments over would give the kept organization two of each. It keeps its document
 *   without `externalId`, with `mergedIntoOrganizationId` and `mergedExternalId`. Someone builds in or sends from an
 *   organization their dashboard doesn't show, or the onboarding ran there before the dashboard settled on the kept
 *   copy. The report lists these under `retiredInUse` with what each holds: they need a person to look at them.
 *
 * Dry run by default: it only reads and reports; `--apply` writes. It needs the region's CLERK_SECRET_KEY: removing
 * the copy Clerk names would break that organization's dashboard. Each run first saves a JSON report under
 * apps/api/admin/backups/merge-duplicate-organizations, with every organization it deletes, and stops if it can't.
 *
 * It doesn't create the unique index on `externalId` (`organization_external_id_unique`, as organization.schema.ts
 * defines it): that is made by hand, once a dry run after `--apply` finds nothing left to do.
 *
 *   pnpm migration ./migrations/merge-duplicate-organizations/merge-duplicate-organizations.migration.ts [--apply]
 */

/** Clerk takes up to 100 `organization_id` filters in one organization list request. */
const CLERK_ORGANIZATION_ID_FILTER_LIMIT = 100;
const BULK_WRITE_BATCH_SIZE = 500;
/** Counts in the report stop here: enough to tell a copy in use from one that isn't. */
const COUNT_LIMIT = 1000;
/** A new organization starts with Development and Production. */
const STARTING_ENVIRONMENTS = 2;
const REPORT_FOLDER = 'merge-duplicate-organizations';

export enum KeepReason {
  /** The Clerk organization's `externalOrgId` is this copy: every dashboard session uses it. */
  CLERK = 'clerk',
  /** Clerk has no organization with this id any more. */
  CLERK_ORGANIZATION_GONE = 'clerk-organization-gone',
  /** The Clerk organization's `externalOrgId` is unset or none of the copies. */
  CLERK_NAMES_NONE = 'clerk-names-none',
}

export type OrganizationCopy = { _id: Types.ObjectId; name?: string; apiServiceLevel?: string; createdAt?: Date };

export type DuplicateGroup = { externalId: string; organizations: OrganizationCopy[] };

/** What a Clerk organization keeps: its name, and the Novu organization its sessions use. */
export type ClerkOrganization = { name?: string; novuOrganizationId?: string };

type DataLabel = 'workflows' | 'subscribers' | 'topics' | 'ownIntegrations' | 'notifications';

/** What a copy holds beyond what every organization starts with. Counts stop at COUNT_LIMIT. */
export type CopyData = Record<DataLabel, number> & { environments: number; lastNotificationAt?: Date };

export type Merge = {
  externalId: string;
  keep: OrganizationCopy;
  reason: KeepReason;
  /** Copies not in use: deleted, the organization document only. */
  delete: OrganizationCopy[];
  /** Copies in use: retired, for a person to look at. */
  retire: OrganizationCopy[];
};

/** The documents deleting the copies not in use removes, whole, to put back if ever needed. */
type DocumentsToDelete = { organizations: Document[] };

type ClerkOrganizationJson = { id: string; name?: string; public_metadata?: { externalOrgId?: unknown } | null };

/** What only use makes: a new organization's environments start with none of it. */
const DATA_SITES: { label: DataLabel; collection: string; filter?: Document }[] = [
  { label: 'workflows', collection: 'notificationtemplates' },
  { label: 'subscribers', collection: 'subscribers' },
  { label: 'topics', collection: 'topics' },
  // Every environment starts with Novu's own integrations (in-app, email, the managed agent runtime).
  { label: 'ownIntegrations', collection: 'integrations', filter: { providerId: { $not: /^novu(-|$)/ } } },
  { label: 'notifications', collection: 'notifications' },
];

export async function run({ apply }: { apply: boolean }): Promise<void> {
  console.log(`Start migration - merge duplicate organizations (${apply ? 'apply' : 'dry run'})`);

  if (!process.env.MONGO_URL) {
    throw new Error('MONGO_URL is not set');
  }

  if (!process.env.CLERK_SECRET_KEY) {
    throw new Error(
      "CLERK_SECRET_KEY is not set. Clerk names the copy each organization's dashboard uses, and removing that one " +
        'would break it.'
    );
  }

  const dalService = new DalService();
  // Building every schema index of the collections this reads is not this migration's job.
  await dalService.connect(process.env.MONGO_URL, { autoIndex: false });

  try {
    const { db } = dalService.connection;
    if (!db) {
      throw new Error('Not connected to MongoDB');
    }

    const organizations = db.collection('organizations');
    const groups = await findDuplicateGroups(organizations);
    const clerkOrganizations = await findClerkOrganizations(groups.map((group) => group.externalId));
    // The kept copies' too: a kept copy with nothing next to a retired one in use is the case to look at.
    const dataOf = await findCopyData(
      db,
      groups.flatMap((group) => group.organizations)
    );
    const merges = groups.map((group) => planMerge(group, clerkOrganizations, dataOf));
    const documentsToDelete = await findDocumentsToDelete(organizations, merges);
    const report = buildReport({ apply, merges, clerkOrganizations, dataOf, documentsToDelete });
    printSummary(report);
    // Saved before anything is written, so a run that stops halfway still says what it set out to do, and a deleted
    // copy can be put back. If it can't be saved, this throws and nothing is written.
    await writeJsonBackup(REPORT_FOLDER, apply ? 'apply' : 'dry-run', report);

    if (apply) {
      await deleteCopies(organizations, merges);
      await retireCopies(organizations, merges);
    }

    console.log('End migration.');
  } finally {
    await dalService.disconnect();
  }
}

export async function findDuplicateGroups(organizations: Collection): Promise<DuplicateGroup[]> {
  const groups = await organizations
    .aggregate<{ _id: string; organizations: OrganizationCopy[] }>(
      [
        // The organizations the unique index holds.
        { $match: ORGANIZATION_EXTERNAL_ID_PARTIAL_FILTER },
        {
          $group: {
            _id: '$externalId',
            organizations: {
              $push: { _id: '$_id', name: '$name', apiServiceLevel: '$apiServiceLevel', createdAt: '$createdAt' },
            },
            count: { $sum: 1 },
          },
        },
        { $match: { count: { $gt: 1 } } },
        { $sort: { _id: 1 } },
      ],
      { allowDiskUse: true }
    )
    .toArray();

  return groups.map((group) => ({ externalId: group._id, organizations: group.organizations }));
}

/** Clerk's organization for each id, by id. An id Clerk has no organization for is missing from the map. */
export async function findClerkOrganizations(clerkOrganizationIds: string[]): Promise<Map<string, ClerkOrganization>> {
  const apiUrl = (process.env.CLERK_API_URL || 'https://api.clerk.com').replace(/\/+$/, '');
  const found = new Map<string, ClerkOrganization>();
  // Every Clerk organization id starts with `org_`; any other id has no Clerk organization.
  const ids = clerkOrganizationIds.filter((id) => id.startsWith('org_'));

  for (let start = 0; start < ids.length; start += CLERK_ORGANIZATION_ID_FILTER_LIMIT) {
    const batch = ids.slice(start, start + CLERK_ORGANIZATION_ID_FILTER_LIMIT);
    const query = new URLSearchParams({ limit: String(batch.length) });
    for (const id of batch) {
      query.append('organization_id', id);
    }

    const response = await fetch(`${apiUrl}/v1/organizations?${query}`, {
      headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}` },
    });

    if (!response.ok) {
      throw new Error(`Clerk answered ${response.status} to the organization list request: ${await response.text()}`);
    }

    const body = (await response.json()) as ClerkOrganizationJson[] | { data: ClerkOrganizationJson[] };

    for (const organization of Array.isArray(body) ? body : body.data) {
      const novuOrganizationId = organization.public_metadata?.externalOrgId;
      found.set(organization.id, {
        name: organization.name,
        novuOrganizationId: typeof novuOrganizationId === 'string' ? novuOrganizationId : undefined,
      });
    }
  }

  return found;
}

/** What each copy holds, by the copy's id. */
export async function findCopyData(db: Db, copies: OrganizationCopy[]): Promise<Map<string, CopyData>> {
  const dataOf = new Map<string, CopyData>(
    copies.map((copy) => [
      String(copy._id),
      { environments: 0, workflows: 0, subscribers: 0, topics: 0, ownIntegrations: 0, notifications: 0 },
    ])
  );

  if (copies.length === 0) {
    return dataOf;
  }

  const environments = await db
    .collection('environments')
    .find(
      { _organizationId: { $in: storedIds(copies.map((copy) => copy._id)) } },
      { projection: { _organizationId: 1 } }
    )
    .toArray();

  for (const environment of environments) {
    const data = dataOf.get(String(environment._organizationId));
    if (!data) {
      continue;
    }

    data.environments += 1;

    const counts = await Promise.all(
      DATA_SITES.map((site) =>
        db
          .collection(site.collection)
          .countDocuments({ _environmentId: environment._id, ...site.filter }, { limit: COUNT_LIMIT })
      )
    );
    DATA_SITES.forEach((site, index) => {
      data[site.label] = Math.min(COUNT_LIMIT, data[site.label] + counts[index]);
    });

    const lastNotification = await db
      .collection('notifications')
      .findOne({ _environmentId: environment._id }, { sort: { createdAt: -1 }, projection: { createdAt: 1 } });
    if (lastNotification?.createdAt && time(lastNotification.createdAt) > time(data.lastNotificationAt)) {
      data.lastNotificationAt = lastNotification.createdAt;
    }
  }

  return dataOf;
}

/** Whether a copy holds anything an organization doesn't start with, or is on a paid plan. */
export function inUse(copy: OrganizationCopy, data: CopyData | undefined): boolean {
  return usage(copy, data).length > 0;
}

/** What shows a copy is in use, for people to read: "plan: business", "subscribers: 3", ... */
function usage(copy: OrganizationCopy, data: CopyData | undefined): string[] {
  const signs: string[] = [];
  if (copy.apiServiceLevel && copy.apiServiceLevel !== ApiServiceLevelEnum.FREE) {
    signs.push(`plan: ${copy.apiServiceLevel}`);
  }

  if (!data) {
    return signs;
  }

  if (data.environments > STARTING_ENVIRONMENTS) {
    signs.push(`environments: ${data.environments}`);
  }

  for (const site of DATA_SITES) {
    if (data[site.label] > 0) {
      signs.push(`${site.label}: ${data[site.label] >= COUNT_LIMIT ? `${COUNT_LIMIT}+` : data[site.label]}`);
    }
  }

  return signs;
}

export function planMerge(
  group: DuplicateGroup,
  clerkOrganizations: Map<string, ClerkOrganization>,
  dataOf: Map<string, CopyData>
): Merge {
  const clerkOrganization = clerkOrganizations.get(group.externalId);
  const named = clerkOrganization?.novuOrganizationId
    ? group.organizations.find((copy) => String(copy._id) === clerkOrganization.novuOrganizationId)
    : undefined;
  const byAge = [...group.organizations].sort(oldestFirst);
  const keep = named ?? byAge.find((copy) => inUse(copy, dataOf.get(String(copy._id)))) ?? byAge[0];

  let reason = KeepReason.CLERK;
  if (!named) {
    reason = clerkOrganization ? KeepReason.CLERK_NAMES_NONE : KeepReason.CLERK_ORGANIZATION_GONE;
  }

  const others = group.organizations.filter((copy) => copy !== keep);
  const used = (copy: OrganizationCopy) => inUse(copy, dataOf.get(String(copy._id)));

  return {
    externalId: group.externalId,
    keep,
    reason,
    delete: others.filter((copy) => !used(copy)),
    retire: others.filter(used),
  };
}

async function findDocumentsToDelete(organizations: Collection, merges: Merge[]): Promise<DocumentsToDelete> {
  const ids = merges.flatMap((merge) => merge.delete.map((copy) => copy._id));

  return { organizations: await organizations.find({ _id: { $in: ids } }).toArray() };
}

async function deleteCopies(organizations: Collection, merges: Merge[]): Promise<void> {
  await bulkWriteInBatches(
    organizations,
    merges.flatMap((merge) =>
      merge.delete.map((copy) => ({ deleteOne: { filter: { _id: copy._id, externalId: merge.externalId } } }))
    )
  );
}

/** An organization's id as other documents keep it: an ObjectId, or a string in older documents. */
function storedIds(ids: Types.ObjectId[]): (Types.ObjectId | string)[] {
  return ids.flatMap((id) => [id, String(id)]);
}

async function retireCopies(organizations: Collection, merges: Merge[]): Promise<void> {
  const mergedAt = new Date();
  const operations: AnyBulkWriteOperation[] = merges.flatMap((merge) =>
    merge.retire.map((copy) => ({
      updateOne: {
        filter: { _id: copy._id, externalId: merge.externalId },
        update: {
          $set: { mergedIntoOrganizationId: merge.keep._id, mergedExternalId: merge.externalId, mergedAt },
          $unset: { externalId: '' },
        },
      },
    }))
  );

  await bulkWriteInBatches(organizations, operations);
}

type Report = ReturnType<typeof buildReport>;

function buildReport({
  apply,
  merges,
  clerkOrganizations,
  dataOf,
  documentsToDelete,
}: {
  apply: boolean;
  merges: Merge[];
  clerkOrganizations: Map<string, ClerkOrganization>;
  dataOf: Map<string, CopyData>;
  documentsToDelete: DocumentsToDelete;
}) {
  const keptBecause: Record<string, number> = {};
  for (const merge of merges) {
    keptBecause[merge.reason] = (keptBecause[merge.reason] ?? 0) + 1;
  }

  const describe = (copy: OrganizationCopy) => ({
    id: String(copy._id),
    name: copy.name,
    createdAt: copy.createdAt,
    apiServiceLevel: copy.apiServiceLevel,
    inUse: inUse(copy, dataOf.get(String(copy._id))),
    usage: usage(copy, dataOf.get(String(copy._id))),
    data: dataOf.get(String(copy._id)),
  });

  const reported = merges.map((merge) => ({
    externalId: merge.externalId,
    clerkName: clerkOrganizations.get(merge.externalId)?.name,
    keptBecause: merge.reason,
    keep: describe(merge.keep),
    delete: merge.delete.map(describe),
    retire: merge.retire.map(describe),
  }));

  // Copies someone uses although their dashboard shows the kept one.
  const retiredInUse = reported.flatMap((merge) =>
    merge.retire.map((copy) => ({
      externalId: merge.externalId,
      keep: merge.keep.id,
      retire: copy.id,
      usage: copy.usage,
      apiServiceLevel: copy.apiServiceLevel,
      data: copy.data,
    }))
  );

  return {
    mode: apply ? 'apply' : 'dry-run',
    ranAt: new Date().toISOString(),
    summary: {
      sharedExternalIds: merges.length,
      keptBecause,
      organizationsToDelete: documentsToDelete.organizations.length,
      organizationsToRetire: retiredInUse.length,
    },
    retiredInUse,
    merges: reported,
    documentsToDelete,
  };
}

function printSummary(report: Report): void {
  console.log(JSON.stringify(report.summary, null, 2));

  if (report.merges.length > 0) {
    console.table(
      report.merges.slice(0, 20).map((merge) => ({
        externalId: merge.externalId,
        keep: merge.keep.id,
        keptBecause: merge.keptBecause,
        delete: merge.delete.map((copy) => copy.id).join(', '),
        retire: merge.retire.map((copy) => copy.id).join(', '),
      }))
    );
  }

  if (report.retiredInUse.length > 0) {
    console.log('Copies retired, not deleted, because they hold something (a person should look at them):');
    console.table(
      report.retiredInUse.slice(0, 20).map((copy) => ({
        externalId: copy.externalId,
        keep: copy.keep,
        retire: copy.retire,
        inUse: copy.usage.join(', '),
        lastNotificationAt: copy.data?.lastNotificationAt,
      }))
    );
  }
}

async function bulkWriteInBatches(collection: Collection, operations: AnyBulkWriteOperation[]): Promise<void> {
  for (let start = 0; start < operations.length; start += BULK_WRITE_BATCH_SIZE) {
    await collection.bulkWrite(operations.slice(start, start + BULK_WRITE_BATCH_SIZE), { ordered: false });
  }
}

function time(date: Date | undefined): number {
  return date ? new Date(date).getTime() : 0;
}

function oldestFirst(a: OrganizationCopy, b: OrganizationCopy): number {
  const created = (copy: OrganizationCopy) => time(copy.createdAt) || copy._id.getTimestamp().getTime();

  return created(a) - created(b) || String(a._id).localeCompare(String(b._id));
}

if (require.main === module) {
  run({ apply: process.argv.includes('--apply') })
    .then(() => {
      console.log('Migration completed successfully');
      process.exit(0);
    })
    .catch((error) => {
      console.error('Migration failed', error);
      process.exit(1);
    });
}
