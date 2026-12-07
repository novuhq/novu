import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FeatureFlagsKeysEnum } from '@novu/shared';
import { PinoLogger } from 'nestjs-pino';
import { FeatureFlagsService } from '../../feature-flags/feature-flags.service';
import { ClickHouseService } from '../clickhouse.service';
import { ClickHouseBatchService } from '../clickhouse-batch.service';
import { QueryBuilder } from '../log.repository';
import { RequestLogRepository } from './request-log.repository';
import { REQUESTS_V2_DDL, RequestLog, RequestLogSourceEnum } from './request-log.schema';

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

  describe('create', () => {
    const row: Omit<RequestLog, 'expires_at' | 'transaction_ids'> = {
      id: 'req_1',
      created_at: new Date('2026-12-06T10:00:00.000Z'),
      path: '/v1/subscribers/sub_1',
      url: '/v1/subscribers/sub_1',
      url_pattern: '/v1/subscribers/:subscriberId',
      hostname: 'api.novu.co',
      status_code: 200,
      method: 'GET',
      transaction_id: '',
      ip: '127.0.0.1',
      user_agent: '',
      request_body: '',
      response_body: '',
      user_id: 'user_1',
      organization_id: 'org_1',
      environment_id: 'env_1',
      auth_type: 'ApiKey',
      duration_ms: 5,
      source: RequestLogSourceEnum.HTTP,
      api_key_last4: 'abcd',
    };
    const context = { organizationId: 'org_1', environmentId: 'env_1', userId: 'user_1' };

    function buildBatchingRepository(isBatchingEnabled: boolean) {
      const clickhouseService = {
        client: {},
        exec: vi.fn().mockResolvedValue(undefined),
        insert: vi.fn().mockResolvedValue(undefined),
      };
      const featureFlagsService = {
        getFlag: vi.fn(async ({ key, defaultValue }: { key: FeatureFlagsKeysEnum; defaultValue: unknown }) =>
          key === FeatureFlagsKeysEnum.IS_CLICKHOUSE_BATCHING_ENABLED ? isBatchingEnabled : defaultValue
        ),
      };
      const batchService = { add: vi.fn() };
      const repository = new RequestLogRepository(
        clickhouseService as unknown as ClickHouseService,
        { setContext: vi.fn(), error: vi.fn(), warn: vi.fn() } as unknown as PinoLogger,
        featureFlagsService as unknown as FeatureFlagsService,
        batchService as unknown as ClickHouseBatchService
      );

      return { repository, clickhouseService, batchService };
    }

    it('hands the row to the batch service when ClickHouse batching is on', async () => {
      const { repository, clickhouseService, batchService } = buildBatchingRepository(true);

      await repository.create(row, context);

      expect(batchService.add).toHaveBeenCalledWith(
        'requests_v2',
        expect.objectContaining({ id: 'req_1', api_key_last4: 'abcd' }),
        expect.objectContaining({ maxBatchSize: 500, flushIntervalMs: 3000 })
      );
      expect(clickhouseService.insert).not.toHaveBeenCalled();
    });

    it('inserts the row directly when ClickHouse batching is off', async () => {
      const { repository, clickhouseService, batchService } = buildBatchingRepository(false);

      await repository.create(row, context);

      expect(batchService.add).not.toHaveBeenCalled();
      expect(clickhouseService.insert).toHaveBeenCalledWith(
        'requests_v2',
        [expect.objectContaining({ id: 'req_1' })],
        expect.anything()
      );
    });
  });
});
