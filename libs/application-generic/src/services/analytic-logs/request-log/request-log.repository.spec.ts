import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PinoLogger } from 'nestjs-pino';
import { FeatureFlagsService } from '../../feature-flags/feature-flags.service';
import { ClickHouseService } from '../clickhouse.service';
import { QueryBuilder } from '../log.repository';
import { RequestLogRepository } from './request-log.repository';
import { REQUESTS_V2_DDL, RequestLog } from './request-log.schema';

const MIGRATION_PATH = resolve(
  __dirname,
  '../../../../../../apps/api/migrations/clickhouse-migrations/8_create_requests_v2.sql'
);

function statements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function buildRepository() {
  const clickhouseService = {
    exec: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue({ data: [{ total: 0 }], rows: 1 }),
  };
  const logger = { setContext: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const repository = new RequestLogRepository(
    clickhouseService as unknown as ClickHouseService,
    logger as unknown as PinoLogger,
    {} as FeatureFlagsService
  );

  return { repository, clickhouseService };
}

describe('RequestLogRepository', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the DDL constant identical to the migration's CREATE TABLE", () => {
    const [createTable] = statements(readFileSync(MIGRATION_PATH, 'utf8'));

    expect(statements(REQUESTS_V2_DDL)).toEqual([createTable]);
  });

  it('creates the local and test table from the DDL constant', () => {
    vi.stubEnv('NODE_ENV', 'test');
    const { clickhouseService } = buildRepository();

    expect(clickhouseService.exec.mock.calls).toEqual([[{ query: REQUESTS_V2_DDL }]]);
  });

  it('filters on one transaction id in transaction_ids, passed as a String parameter', async () => {
    const { repository, clickhouseService } = buildRepository();
    const where = new QueryBuilder<RequestLog>({ environmentId: 'env_1' }).whereHas('transaction_ids', 'txn_2').build();

    await repository.count({ where });

    const [{ query, params }] = clickhouseService.query.mock.calls[0];
    expect(query).toContain('has(transaction_ids, {param_1_transactionids:String})');
    expect(params).toEqual({ param_0_environmentid: 'env_1', param_1_transactionids: 'txn_2' });
  });
});
