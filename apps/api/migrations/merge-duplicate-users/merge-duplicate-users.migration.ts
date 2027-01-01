import '../../src/config';

import { setTimeout as sleep } from 'node:timers/promises';
import { DalService, type mongoose, Types, USER_EXTERNAL_ID_PARTIAL_FILTER } from '@novu/dal';
import { writeJsonBackup } from '../../admin/make-json-backup';

type Db = mongoose.mongo.Db;
type Collection = mongoose.mongo.Collection;
type AnyBulkWriteOperation = mongoose.mongo.AnyBulkWriteOperation;
type Document = mongoose.mongo.Document;

/**
 * Merges the Novu users that share one sign-in account (`externalId`).
 *
 * A person's first requests made their user with an upsert on `externalId`, which had no unique index, so requests
 * that arrived together each inserted a copy. Of a person's copies this keeps the one Clerk names: Clerk keeps a Novu
 * id as the account's `external_id`, and every sign-in since uses it. When Clerk names none of them (the account is
 * gone, or the id is another region's), it keeps the oldest, the one the API finds first.
 *
 * The other copies are deleted, after what points at them is moved to the kept user: API keys, which stop working when
 * their user is missing, and who created or last changed a workflow, step, layout, change, variable, agent or Copilot
 * setting, and Copilot chats. An API pod keeps an API key's user for a minute, so for a while after the move a request
 * can still act as a copy and make something that points at it, such as a new environment's key: `--apply` waits that
 * out, looks again, and moves what was made meanwhile before it deletes the copies. What this leaves alone keeps a
 * deleted copy's id: audit events (which keep the person's name too), jobs on their way, who last saved a preference or
 * deleted a workflow.
 *
 * Dry run by default: it only reads and reports; `--apply` writes. On Cloud it needs the region's CLERK_SECRET_KEY;
 * `--without-clerk` is for databases without Clerk, such as self-hosted Better Auth. Each run first saves a JSON report
 * under apps/api/admin/backups/merge-duplicate-users, with every user it deletes and every reference it moves (people's
 * emails included), and stops if it can't; what it moves after the wait goes in an `apply-late` report first.
 *
 * It doesn't create the unique index on `externalId` (`user_external_id_unique`, as user.schema.ts defines it): that
 * is made by hand, once a dry run after `--apply` finds nothing left to merge.
 *
 *   pnpm migration ./migrations/merge-duplicate-users/merge-duplicate-users.migration.ts [--apply] [--without-clerk]
 */

/** Clerk takes up to 100 `user_id` filters in one user list request. */
const CLERK_USER_ID_FILTER_LIMIT = 100;
const BULK_WRITE_BATCH_SIZE = 500;
const REPORT_FOLDER = 'merge-duplicate-users';
/** An API pod keeps an API key's user for a minute (InMemoryLRUCacheStore.API_KEY_USER); this leaves room to spare. */
const SETTLE_MS = 2 * 60 * 1000;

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
  delete: UserCopy[];
  /** The kept user's email, when another copy or Clerk has a newer one. */
  email?: { from?: string; to: string };
};

/** Where a user's id is kept: in `field`, or in `field` of every item of `array`, which `itemId` tells apart. */
type ReferenceSite = { collection: string; array?: string; field: string; itemId?: string };

/** A user's id as a document keeps it: an ObjectId, or a string in older documents and in a few string fields. */
type StoredUserId = Types.ObjectId | string;

/** An array item a reference moves: its place in the array, and its `itemId` when it has one. */
type MovedItem = { position: number; id?: string };

/** `items` is set for an array: the items whose user this moves. */
type Reference = { documentId: Types.ObjectId; from: StoredUserId; to: StoredUserId; items?: MovedItem[] };

type ClerkUserJson = {
  id: string;
  external_id?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: { id: string; email_address: string }[];
};

/**
 * Members aren't here: Clerk keeps the memberships on Cloud, Better Auth on self-hosted. Neither are records of the
 * past (audit events, who last saved a preference, who deleted a workflow) or jobs on their way: those keep the
 * deleted copy's id.
 */
const REFERENCE_SITES: ReferenceSite[] = [
  // An API request acts as its key's user, and a key whose user is missing is refused.
  { collection: 'environments', array: 'apiKeys', field: '_userId', itemId: 'hash' },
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

export async function run({
  apply,
  withoutClerk,
  settle = () => sleep(SETTLE_MS),
}: {
  apply: boolean;
  withoutClerk: boolean;
  /** Waits until no API pod still holds a session as one of the copies. */
  settle?: () => Promise<void>;
}): Promise<void> {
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
    const keptIdOf = new Map(
      merges.flatMap((merge) => merge.delete.map((copy) => [String(copy._id), merge.keep._id] as const))
    );
    const referencesBySite = await findAllReferences(db, keptIdOf);
    const usersToDelete = await users
      .find({ _id: { $in: merges.flatMap((merge) => merge.delete.map((copy) => copy._id)) } })
      .toArray();
    const report = buildReport({ apply, merges, referencesBySite, usersToDelete });
    printSummary(report);
    // Saved before anything is written, so a run that stops halfway still says what it set out to do, and what it moved
    // or deleted can be put back. If it can't be saved, this throws and nothing is written.
    await writeJsonBackup(REPORT_FOLDER, apply ? 'apply' : 'dry-run', report);

    if (apply) {
      // References first: an API key moved to the kept user keeps working once its old user is gone.
      await moveAllReferences(db, referencesBySite);

      if (merges.length > 0) {
        console.log(`Waiting ${SETTLE_MS / 1000}s for API key sessions cached as the copies to expire.`);
        await settle();
        const lateReferencesBySite = await findAllReferences(db, keptIdOf);
        await writeJsonBackup(REPORT_FOLDER, 'apply-late', {
          ranAt: new Date().toISOString(),
          references: describeReferences(lateReferencesBySite),
        });
        await moveAllReferences(db, lateReferencesBySite);
        const lateCount = [...lateReferencesBySite.values()].reduce(
          (count, references) => count + references.length,
          0
        );
        console.log(`Moved ${lateCount} references made while waiting.`);
      }

      // Copies before emails: on self-hosted, where an email is unique, a copy that has the newest one would refuse it.
      await deleteCopies(users, merges);
      await updateEmails(users, merges);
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

  // Clerk's email is the current one. Without it, the copy changed last has it, since Clerk's update webhook changes
  // only one copy.
  const changedLast = [...group.users].sort((a, b) => time(b.updatedAt) - time(a.updatedAt));
  const newestEmail = account?.primaryEmail ?? changedLast.find((user) => user.email)?.email;

  return {
    externalId: group.externalId,
    keep,
    reason,
    delete: group.users.filter((user) => user !== keep),
    ...(newestEmail && newestEmail !== keep.email ? { email: { from: keep.email, to: newestEmail } } : {}),
  };
}

/** The references to the copies this deletes, at every site. */
async function findAllReferences(
  db: Db,
  keptIdOf: Map<string, Types.ObjectId>
): Promise<Map<ReferenceSite, Reference[]>> {
  const referencesBySite = new Map<ReferenceSite, Reference[]>();
  for (const site of REFERENCE_SITES) {
    referencesBySite.set(site, await findReferences(db, site, keptIdOf));
  }

  return referencesBySite;
}

/** The references to the copies this deletes at one site, each with the kept user's id stored the same way. */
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
  const cursor = db
    .collection(site.collection)
    .find({ [path]: { $in: ids } }, { projection: projectionOf(site, path) });
  const references: Reference[] = [];

  for await (const document of cursor) {
    for (const named of usersNamedIn(document, site)) {
      const keptId = keptIdOf.get(String(named.userId));
      if (keptId) {
        references.push({
          documentId: document._id as Types.ObjectId,
          from: named.userId,
          to: typeof named.userId === 'string' ? String(keptId) : keptId,
          items: named.items,
        });
      }
    }
  }

  return references;
}

function projectionOf(site: ReferenceSite, path: string): Document {
  const projection: Document = { [path]: 1 };
  if (site.array && site.itemId) {
    projection[`${site.array}.${site.itemId}`] = 1;
  }

  return projection;
}

/**
 * The users a document names at `site`, once per id and type. For an array, each comes with the items that name it:
 * one update moves every item that has the id.
 */
function usersNamedIn(document: Document, site: ReferenceSite): { userId: StoredUserId; items?: MovedItem[] }[] {
  if (!site.array) {
    const userId = userIdAt(document, site.field);

    return userId === undefined ? [] : [{ userId }];
  }

  const found = new Map<string, { userId: StoredUserId; items: MovedItem[] }>();
  ((document[site.array] as Document[] | undefined) ?? []).forEach((item, position) => {
    const userId = userIdAt(item, site.field);
    if (userId === undefined) {
      return;
    }

    const key = `${typeof userId}:${String(userId)}`;
    const entry = found.get(key) ?? { userId, items: [] };
    const id = site.itemId ? item[site.itemId] : undefined;
    entry.items.push({ position, id: typeof id === 'string' ? id : undefined });
    found.set(key, entry);
  });

  return [...found.values()];
}

/** The user id at a dotted path of a document, if one is there. */
function userIdAt(item: Document, path: string): StoredUserId | undefined {
  let value: unknown = item;
  for (const key of path.split('.')) {
    value = (value as Document | undefined)?.[key];
  }

  return typeof value === 'string' || value instanceof Types.ObjectId ? value : undefined;
}

async function moveAllReferences(db: Db, referencesBySite: Map<ReferenceSite, Reference[]>): Promise<void> {
  for (const [site, references] of referencesBySite) {
    await moveReferences(db, site, references);
  }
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

async function deleteCopies(users: Collection, merges: Merge[]): Promise<void> {
  await bulkWriteInBatches(
    users,
    merges.flatMap((merge) =>
      merge.delete.map((copy) => ({ deleteOne: { filter: { _id: copy._id, externalId: merge.externalId } } }))
    )
  );
}

async function updateEmails(users: Collection, merges: Merge[]): Promise<void> {
  const operations: AnyBulkWriteOperation[] = merges.flatMap((merge) =>
    merge.email ? [{ updateOne: { filter: { _id: merge.keep._id }, update: { $set: { email: merge.email.to } } } }] : []
  );

  await bulkWriteInBatches(users, operations);
}

type Report = ReturnType<typeof buildReport>;

function buildReport({
  apply,
  merges,
  referencesBySite,
  usersToDelete,
}: {
  apply: boolean;
  merges: Merge[];
  referencesBySite: Map<ReferenceSite, Reference[]>;
  usersToDelete: Document[];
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
      usersToDelete: usersToDelete.length,
      keptBecause,
      referencesToMove: referenceCounts,
      emailsToUpdate: merges.filter((merge) => merge.email).length,
    },
    merges: merges.map((merge) => ({
      externalId: merge.externalId,
      keep: String(merge.keep._id),
      keptBecause: merge.reason,
      delete: merge.delete.map((copy) => ({
        id: String(copy._id),
        createdAt: copy.createdAt,
        references: referencesOf.get(String(copy._id)) ?? {},
      })),
      ...(merge.email ? { email: merge.email } : {}),
    })),
    references: describeReferences(referencesBySite),
    // Every user this deletes, whole, to put back if ever needed.
    documentsToDelete: { users: usersToDelete },
  };
}

/**
 * Every reference a run moves, to undo it if ever needed: how the id is stored, and for an array (API keys) which items
 * had it.
 */
function describeReferences(referencesBySite: Map<ReferenceSite, Reference[]>) {
  return Object.fromEntries(
    [...referencesBySite].map(([site, references]) => [
      siteLabel(site),
      references.map((reference) => ({
        documentId: String(reference.documentId),
        from: String(reference.from),
        to: String(reference.to),
        storedAs: typeof reference.from === 'string' ? 'string' : 'ObjectId',
        items: reference.items,
      })),
    ])
  );
}

function printSummary(report: Report): void {
  console.log(JSON.stringify(report.summary, null, 2));
  console.table(
    report.merges.slice(0, 20).map((merge) => ({
      externalId: merge.externalId,
      keep: merge.keep,
      keptBecause: merge.keptBecause,
      delete: merge.delete.map((copy) => copy.id).join(', '),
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
