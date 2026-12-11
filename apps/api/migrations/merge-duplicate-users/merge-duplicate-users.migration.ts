import '../../src/config';

import {
  DalService,
  type mongoose,
  Types,
  USER_EXTERNAL_ID_INDEX,
  USER_EXTERNAL_ID_INDEX_KEYS,
  USER_EXTERNAL_ID_PARTIAL_FILTER,
} from '@novu/dal';
import { makeJsonBackup } from '../../admin/make-json-backup';

type Db = mongoose.mongo.Db;
type Collection = mongoose.mongo.Collection;
type AnyBulkWriteOperation = mongoose.mongo.AnyBulkWriteOperation;
type Document = mongoose.mongo.Document;

/**
 * Merges the Novu users that share one sign-in account (`externalId`), then makes `externalId` unique.
 *
 * A person's first requests made their user with an upsert on `externalId`, which had no unique index, so requests
 * that arrived together each inserted a copy. Of a person's copies this keeps the one Clerk names: Clerk keeps a Novu id
 * as the account's `external_id`, and every sign-in since uses it. When Clerk names none of them (the account is gone,
 * or the id is another region's), it keeps the oldest, the one the API finds first.
 *
 * The other copies are retired rather than deleted. What points at them is moved to the kept user first: API keys,
 * which stop working when their user is missing, and who created or last changed a workflow, step, layout, change,
 * variable, agent or Copilot setting, and Copilot chats. A retired copy keeps its document without `externalId`, with
 * `mergedIntoUserId` and `mergedExternalId`, so what this leaves alone (audit events, jobs on their way, who last saved
 * a preference, an API key session an API pod still caches) still finds a user. Running it again moves what reached a
 * retired copy since.
 *
 * Dry run by default: it only reads and reports. `--apply` writes, then creates the unique index. On Cloud it needs
 * the region's CLERK_SECRET_KEY; `--without-clerk` is for databases without Clerk, such as self-hosted Better Auth.
 * Each run saves a JSON report (people's emails included) under apps/api/admin/backups/merge-duplicate-users.
 *
 *   pnpm migration ./migrations/merge-duplicate-users/merge-duplicate-users.migration.ts [--apply] [--without-clerk]
 */

/** Clerk takes up to 100 `user_id` filters in one user list request. */
const CLERK_USER_ID_FILTER_LIMIT = 100;
const BULK_WRITE_BATCH_SIZE = 500;
const REPORT_FOLDER = 'merge-duplicate-users';

export enum KeepReason {
  /** Clerk's `external_id` is this copy: every sign-in uses it. */
  CLERK = 'clerk',
  /** Clerk has no account with this id any more. */
  CLERK_ACCOUNT_GONE = 'clerk-account-gone',
  /** Clerk's `external_id` is unset or none of the copies, such as an id from another region. */
  CLERK_NAMES_NONE = 'clerk-names-none',
  /** Run with `--without-clerk`. */
  CLERK_NOT_ASKED = 'clerk-not-asked',
}

export type UserCopy = { _id: Types.ObjectId; email?: string; createdAt?: Date; updatedAt?: Date };

export type DuplicateGroup = { externalId: string; users: UserCopy[] };

/** What Clerk keeps for an account: the Novu id it signs in with, and its primary email. */
export type ClerkAccount = { novuUserId?: string; primaryEmail?: string };

export type Merge = {
  externalId: string;
  keep: UserCopy;
  reason: KeepReason;
  retire: UserCopy[];
  /** The kept user's email, when another copy or Clerk has a newer one. */
  email?: { from?: string; to: string };
};

/** Where a user's id is kept: in `field`, or in `field` of every item of `array`. */
type ReferenceSite = { collection: string; array?: string; field: string };

/** A user's id as a document keeps it: an ObjectId, or a string in older documents and in a few string fields. */
type StoredUserId = Types.ObjectId | string;

type Reference = { documentId: Types.ObjectId; from: StoredUserId; to: StoredUserId };

type ClerkUserJson = {
  id: string;
  external_id?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: { id: string; email_address: string }[];
};

/**
 * Members aren't here: Clerk keeps the memberships on Cloud, Better Auth on self-hosted. Neither are places that keep
 * a record of the past or that are deleted (audit events, jobs, who last saved a preference, who deleted a workflow):
 * retired copies keep their document, so those still find a user.
 */
const REFERENCE_SITES: ReferenceSite[] = [
  // An API request acts as its key's user, and a key whose user is missing is refused.
  { collection: 'environments', array: 'apiKeys', field: '_userId' },
  { collection: 'notificationtemplates', field: '_creatorId' },
  { collection: 'notificationtemplates', field: '_updatedBy' },
  { collection: 'messagetemplates', field: '_creatorId' },
  { collection: 'layouts', field: '_creatorId' },
  { collection: 'layouts', field: '_updatedBy' },
  { collection: 'changes', field: '_creatorId' },
  { collection: 'environmentvariables', field: '_updatedBy' },
  { collection: 'agents', field: 'createdBy' },
  { collection: 'aichats', field: '_userId' },
  { collection: 'organizations', field: 'copilotSettings.enabledBy._userId' },
];

export async function run({ apply, withoutClerk }: { apply: boolean; withoutClerk: boolean }): Promise<void> {
  console.log(`Start migration - merge duplicate users (${apply ? 'apply' : 'dry run'})`);

  if (!process.env.MONGO_URL) {
    throw new Error('MONGO_URL is not set');
  }

  if (!withoutClerk && !process.env.CLERK_SECRET_KEY) {
    throw new Error(
      'CLERK_SECRET_KEY is not set. Clerk names the copy each person signs in with; pass --without-clerk only for a ' +
        'database without Clerk.'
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

    const users = db.collection('users');
    const groups = await findDuplicateGroups(users);
    const accounts = withoutClerk ? undefined : await findClerkAccounts(groups.map((group) => group.externalId));
    const merges = groups.map((group) => planMerge(group, accounts));
    const keptIdOf = resolveKeptIds(await findRetiredCopies(users), merges);
    const referencesBySite = new Map<ReferenceSite, Reference[]>();

    for (const site of REFERENCE_SITES) {
      referencesBySite.set(site, await findReferences(db, site, keptIdOf));
    }

    const indexExists = await users.indexExists(USER_EXTERNAL_ID_INDEX);
    const report = buildReport({ apply, merges, referencesBySite, indexExists });
    printSummary(report);
    // Saved before anything is written, so a run that stops halfway still says what it set out to do.
    await makeJsonBackup(REPORT_FOLDER, apply ? 'apply' : 'dry-run', report);

    if (apply) {
      // References first: an API key moved to the kept user keeps working while its old user is retired.
      for (const [site, references] of referencesBySite) {
        await moveReferences(db, site, references);
      }

      await retireCopies(users, merges);
      await updateEmails(users, merges);

      if (!indexExists) {
        await createExternalIdIndex(users);
      }
    }

    console.log('End migration.');
  } finally {
    await dalService.disconnect();
  }
}

export async function findDuplicateGroups(users: Collection): Promise<DuplicateGroup[]> {
  const groups = await users
    .aggregate<{ _id: string; users: UserCopy[] }>(
      [
        // The users the unique index holds.
        { $match: USER_EXTERNAL_ID_PARTIAL_FILTER },
        {
          $group: {
            _id: '$externalId',
            users: { $push: { _id: '$_id', email: '$email', createdAt: '$createdAt', updatedAt: '$updatedAt' } },
            count: { $sum: 1 },
          },
        },
        { $match: { count: { $gt: 1 } } },
        { $sort: { _id: 1 } },
      ],
      { allowDiskUse: true }
    )
    .toArray();

  return groups.map((group) => ({ externalId: group._id, users: group.users }));
}

/** Clerk's account for each id, by id. An id Clerk has no account for is missing from the map. */
export async function findClerkAccounts(clerkUserIds: string[]): Promise<Map<string, ClerkAccount>> {
  const apiUrl = (process.env.CLERK_API_URL || 'https://api.clerk.com').replace(/\/+$/, '');
  const accounts = new Map<string, ClerkAccount>();
  // Every Clerk user id starts with `user_`; any other id has no Clerk account.
  const ids = clerkUserIds.filter((id) => id.startsWith('user_'));

  for (let start = 0; start < ids.length; start += CLERK_USER_ID_FILTER_LIMIT) {
    const batch = ids.slice(start, start + CLERK_USER_ID_FILTER_LIMIT);
    const query = new URLSearchParams({ limit: String(batch.length) });
    for (const id of batch) {
      query.append('user_id', id);
    }

    const response = await fetch(`${apiUrl}/v1/users?${query}`, {
      headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}` },
    });

    if (!response.ok) {
      throw new Error(`Clerk answered ${response.status} to the user list request: ${await response.text()}`);
    }

    const body = (await response.json()) as ClerkUserJson[] | { data: ClerkUserJson[] };

    for (const user of Array.isArray(body) ? body : body.data) {
      accounts.set(user.id, {
        novuUserId: user.external_id || undefined,
        primaryEmail: user.email_addresses?.find((address) => address.id === user.primary_email_address_id)
          ?.email_address,
      });
    }
  }

  return accounts;
}

/** `accounts` is undefined when Clerk wasn't asked. */
export function planMerge(group: DuplicateGroup, accounts: Map<string, ClerkAccount> | undefined): Merge {
  const account = accounts?.get(group.externalId);
  const named = account?.novuUserId ? group.users.find((user) => String(user._id) === account.novuUserId) : undefined;
  const keep = named ?? [...group.users].sort(oldestFirst)[0];

  let reason = KeepReason.CLERK_NOT_ASKED;
  if (named) {
    reason = KeepReason.CLERK;
  } else if (accounts) {
    reason = account ? KeepReason.CLERK_NAMES_NONE : KeepReason.CLERK_ACCOUNT_GONE;
  }

  // Clerk's email is the current one. Without it, the copy changed last has it: Clerk's update webhook changes one copy.
  const changedLast = [...group.users].sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
  const newestEmail = account?.primaryEmail ?? changedLast.find((user) => user.email)?.email;

  return {
    externalId: group.externalId,
    keep,
    reason,
    retire: group.users.filter((user) => user !== keep),
    ...(newestEmail && newestEmail !== keep.email ? { email: { from: keep.email, to: newestEmail } } : {}),
  };
}

/** Copies an earlier run retired: their ids, and the user each was merged into. */
async function findRetiredCopies(users: Collection): Promise<Map<string, Types.ObjectId>> {
  const retired = await users
    .find({ mergedIntoUserId: { $exists: true } }, { projection: { mergedIntoUserId: 1 } })
    .toArray();

  return new Map(retired.map((copy) => [String(copy._id), copy.mergedIntoUserId as Types.ObjectId]));
}

/** Each retired copy's id, from this run or an earlier one, and the user it ends up merged into. */
export function resolveKeptIds(earlier: Map<string, Types.ObjectId>, merges: Merge[]): Map<string, Types.ObjectId> {
  const mergedInto = new Map(earlier);
  for (const merge of merges) {
    for (const copy of merge.retire) {
      mergedInto.set(String(copy._id), merge.keep._id);
    }
  }

  // A kept user can be retired by a later run: follow the chain to the user kept last.
  const keptIdOf = new Map<string, Types.ObjectId>();
  for (const [copyId, firstKeptId] of mergedInto) {
    let keptId = firstKeptId;
    const seen = new Set([copyId]);
    while (mergedInto.has(String(keptId)) && !seen.has(String(keptId))) {
      seen.add(String(keptId));
      keptId = mergedInto.get(String(keptId)) as Types.ObjectId;
    }

    keptIdOf.set(copyId, keptId);
  }

  return keptIdOf;
}

/** The references to retired copies at one site, each with the kept user's id stored the same way (ObjectId or string). */
export async function findReferences(
  db: Db,
  site: ReferenceSite,
  keptIdOf: Map<string, Types.ObjectId>
): Promise<Reference[]> {
  if (keptIdOf.size === 0) {
    return [];
  }

  const path = site.array ? `${site.array}.${site.field}` : site.field;
  // Ids are kept as ObjectIds, but older documents may have strings.
  const ids = [...keptIdOf.keys()].flatMap((id) => [new Types.ObjectId(id), id]);
  const references: Reference[] = [];
  const cursor = db.collection(site.collection).find({ [path]: { $in: ids } }, { projection: { [path]: 1 } });

  for await (const document of cursor) {
    const items: Document[] = site.array ? ((document[site.array] as Document[] | undefined) ?? []) : [document];
    // One reference per id and type in a document: one update moves every item of an array that has it.
    const userIds = new Map<string, StoredUserId>();
    for (const item of items) {
      const userId = userIdAt(item, site.field);
      if (userId !== undefined) {
        userIds.set(`${typeof userId}:${String(userId)}`, userId);
      }
    }

    for (const userId of userIds.values()) {
      const keptId = keptIdOf.get(String(userId));
      if (keptId) {
        references.push({
          documentId: document._id as Types.ObjectId,
          from: userId,
          to: typeof userId === 'string' ? String(keptId) : keptId,
        });
      }
    }
  }

  return references;
}

/** The user id at a dotted path of a document, if one is there. */
function userIdAt(item: Document, path: string): StoredUserId | undefined {
  let value: unknown = item;
  for (const key of path.split('.')) {
    value = (value as Document | undefined)?.[key];
  }

  return typeof value === 'string' || value instanceof Types.ObjectId ? value : undefined;
}

async function moveReferences(db: Db, site: ReferenceSite, references: Reference[]): Promise<void> {
  const operations: AnyBulkWriteOperation[] = references.map((reference) =>
    site.array
      ? {
          updateOne: {
            filter: { _id: reference.documentId },
            update: { $set: { [`${site.array}.$[item].${site.field}`]: reference.to } },
            arrayFilters: [{ [`item.${site.field}`]: reference.from }],
          },
        }
      : {
          updateOne: {
            filter: { _id: reference.documentId, [site.field]: reference.from },
            update: { $set: { [site.field]: reference.to } },
          },
        }
  );

  await bulkWriteInBatches(db.collection(site.collection), operations);
}

async function retireCopies(users: Collection, merges: Merge[]): Promise<void> {
  const mergedAt = new Date();
  const operations: AnyBulkWriteOperation[] = merges.flatMap((merge) =>
    merge.retire.map((copy) => ({
      updateOne: {
        filter: { _id: copy._id, externalId: merge.externalId },
        update: {
          $set: { mergedIntoUserId: merge.keep._id, mergedExternalId: merge.externalId, mergedAt },
          $unset: { externalId: '' },
        },
      },
    }))
  );

  await bulkWriteInBatches(users, operations);
}

async function updateEmails(users: Collection, merges: Merge[]): Promise<void> {
  const operations: AnyBulkWriteOperation[] = merges.flatMap((merge) =>
    merge.email ? [{ updateOne: { filter: { _id: merge.keep._id }, update: { $set: { email: merge.email.to } } } }] : []
  );

  await bulkWriteInBatches(users, operations);
}

async function createExternalIdIndex(users: Collection): Promise<void> {
  // New sign-ups can still race while this runs; the index can't be built until every copy is merged.
  const shared = await users
    .aggregate([
      { $match: USER_EXTERNAL_ID_PARTIAL_FILTER },
      { $group: { _id: '$externalId', count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 20 },
    ])
    .toArray();

  if (shared.length > 0) {
    throw new Error(
      `${USER_EXTERNAL_ID_INDEX} not created: more than one user still has externalId ` +
        `${shared.map((group) => JSON.stringify(group._id)).join(', ')}. Run the migration again.`
    );
  }

  await users.createIndex(USER_EXTERNAL_ID_INDEX_KEYS, {
    unique: true,
    name: USER_EXTERNAL_ID_INDEX,
    partialFilterExpression: USER_EXTERNAL_ID_PARTIAL_FILTER,
  });
  console.log(`Created the ${USER_EXTERNAL_ID_INDEX} index.`);
}

type Report = ReturnType<typeof buildReport>;

function buildReport({
  apply,
  merges,
  referencesBySite,
  indexExists,
}: {
  apply: boolean;
  merges: Merge[];
  referencesBySite: Map<ReferenceSite, Reference[]>;
  indexExists: boolean;
}) {
  const referenceCounts: Record<string, number> = {};
  const referencesOf = new Map<string, Record<string, number>>();

  for (const [site, references] of referencesBySite) {
    const label = siteLabel(site);
    referenceCounts[label] = references.length;

    for (const reference of references) {
      const counts = referencesOf.get(String(reference.from)) ?? {};
      counts[label] = (counts[label] ?? 0) + 1;
      referencesOf.set(String(reference.from), counts);
    }
  }

  const keptBecause: Record<string, number> = {};
  for (const merge of merges) {
    keptBecause[merge.reason] = (keptBecause[merge.reason] ?? 0) + 1;
  }

  return {
    mode: apply ? 'apply' : 'dry-run',
    ranAt: new Date().toISOString(),
    summary: {
      sharedExternalIds: merges.length,
      usersToRetire: merges.reduce((count, merge) => count + merge.retire.length, 0),
      keptBecause,
      referencesToMove: referenceCounts,
      emailsToUpdate: merges.filter((merge) => merge.email).length,
    },
    indexExists,
    merges: merges.map((merge) => ({
      externalId: merge.externalId,
      keep: String(merge.keep._id),
      keptBecause: merge.reason,
      retire: merge.retire.map((copy) => ({
        id: String(copy._id),
        createdAt: copy.createdAt,
        references: referencesOf.get(String(copy._id)) ?? {},
      })),
      ...(merge.email ? { email: merge.email } : {}),
    })),
    // Every reference this moves, to undo it if ever needed.
    references: Object.fromEntries(
      [...referencesBySite].map(([site, references]) => [
        siteLabel(site),
        references.map((reference) => ({
          documentId: String(reference.documentId),
          from: String(reference.from),
          to: String(reference.to),
        })),
      ])
    ),
  };
}

function printSummary(report: Report): void {
  console.log(JSON.stringify(report.summary, null, 2));
  console.log(`${USER_EXTERNAL_ID_INDEX} index exists: ${report.indexExists}`);
  console.table(
    report.merges.slice(0, 20).map((merge) => ({
      externalId: merge.externalId,
      keep: merge.keep,
      keptBecause: merge.keptBecause,
      retire: merge.retire.map((copy) => copy.id).join(', '),
    }))
  );
}

async function bulkWriteInBatches(collection: Collection, operations: AnyBulkWriteOperation[]): Promise<void> {
  for (let start = 0; start < operations.length; start += BULK_WRITE_BATCH_SIZE) {
    await collection.bulkWrite(operations.slice(start, start + BULK_WRITE_BATCH_SIZE), { ordered: false });
  }
}

function siteLabel(site: ReferenceSite): string {
  return `${site.collection}.${site.array ? `${site.array}.` : ''}${site.field}`;
}

function time(date: Date | undefined): number {
  return date ? new Date(date).getTime() : 0;
}

function oldestFirst(a: UserCopy, b: UserCopy): number {
  const created = (user: UserCopy) => time(user.createdAt) || user._id.getTimestamp().getTime();

  return created(a) - created(b) || String(a._id).localeCompare(String(b._id));
}

if (require.main === module) {
  run({ apply: process.argv.includes('--apply'), withoutClerk: process.argv.includes('--without-clerk') })
    .then(() => {
      console.log('Migration completed successfully');
      process.exit(0);
    })
    .catch((error) => {
      console.error('Migration failed', error);
      process.exit(1);
    });
}
