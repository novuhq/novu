import { ContextRepository } from '@novu/dal';
import { expect } from 'chai';

const ENV = '66f000000000000000000001';
const ORG = '66f000000000000000000002';
const ISSUED_AT = 1_790_000_000;

type Row = { type: string; id: string; key: string; data: Record<string, unknown>; createdAt: Date; updatedAt: Date };

/**
 * One context collection held in memory behind the repository's Mongo calls, so a competing unsigned create can be
 * injected between the signed write's steps.
 */
function inMemoryRepository(onFirstMiss?: (rows: Row[]) => void) {
  const repository = new ContextRepository();
  const rows: Row[] = [];
  let missed = false;
  const find = (query: { type: string; id: string }) =>
    rows.find((row) => row.type === query.type && row.id === query.id);
  const matches = (row: Row, query: any) =>
    !query.$or ||
    query.$or.some((clause: any) =>
      clause.updatedAt ? row.updatedAt < clause.updatedAt.$lt : row.updatedAt.getTime() === row.createdAt.getTime()
    );

  Object.assign(repository, {
    findOne: async (query: any) => find(query) ?? null,
    findOneAndUpdate: async (query: any, update: any) => {
      const row = find(query);
      if (!row || !matches(row, query)) {
        if (!row && !missed) {
          missed = true;
          onFirstMiss?.(rows);
        }

        return null;
      }
      row.data = update.$set.data;
      row.updatedAt = new Date();

      return row;
    },
    create: async (doc: any) => {
      if (find(doc)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      const now = new Date();
      const row = { ...doc, createdAt: now, updatedAt: now };
      rows.push(row);

      return row;
    },
  });

  return { repository, rows };
}

function unsignedCreate(rows: Row[], plan: string) {
  const at = new Date((ISSUED_AT - 3600) * 1000);
  rows.push({ type: 'tenant', id: 'acme', key: 'tenant:acme', data: { plan }, createdAt: at, updatedAt: at });
}

describe('ContextRepository.upsertContextsFromPayload', () => {
  it('writes the signed data when an unsigned session creates the context between the signed write and its insert', async () => {
    const { repository, rows } = inMemoryRepository((current) => unsignedCreate(current, 'pro'));

    const [context] = await repository.upsertContextsFromPayload(
      ENV,
      ORG,
      { tenant: { id: 'acme', data: { plan: 'free' } } },
      ISSUED_AT
    );

    expect(context.data).to.deep.equal({ plan: 'free' });
    expect(rows).to.have.length(1);
    expect(rows[0].data).to.deep.equal({ plan: 'free' });
  });

  it('keeps data changed after the token was issued when the context already exists', async () => {
    const { repository, rows } = inMemoryRepository();
    const created = new Date((ISSUED_AT - 3600) * 1000);
    const downgraded = new Date((ISSUED_AT + 5) * 1000);
    rows.push({
      type: 'tenant',
      id: 'acme',
      key: 'tenant:acme',
      data: { plan: 'free' },
      createdAt: created,
      updatedAt: downgraded,
    });

    const [context] = await repository.upsertContextsFromPayload(
      ENV,
      ORG,
      { tenant: { id: 'acme', data: { plan: 'pro' } } },
      ISSUED_AT
    );

    expect(context.data).to.deep.equal({ plan: 'free' });
    expect(rows[0].data).to.deep.equal({ plan: 'free' });
  });

  it('creates a missing context with the signed data', async () => {
    const { repository, rows } = inMemoryRepository();

    await repository.upsertContextsFromPayload(ENV, ORG, { tenant: { id: 'acme', data: { plan: 'pro' } } }, ISSUED_AT);

    expect(rows.map((row) => [row.key, row.data])).to.deep.equal([['tenant:acme', { plan: 'pro' }]]);
  });
});
