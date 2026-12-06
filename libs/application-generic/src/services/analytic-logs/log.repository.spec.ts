import { CHArray, CHString, ClickhouseSchema, InferClickhouseSchemaType } from 'clickhouse-schema';
import { PinoLogger } from 'nestjs-pino';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { ClickHouseService } from './clickhouse.service';
import { LogRepository, QueryBuilder } from './log.repository';

const testSchema = new ClickhouseSchema(
  {
    id: { type: CHString() },
    environment_id: { type: CHString() },
    tags: { type: CHArray(CHString()) },
  },
  { table_name: 'test_logs', order_by: 'id' }
);

type TestLog = InferClickhouseSchemaType<typeof testSchema>;

class TestLogRepository extends LogRepository<typeof testSchema, TestLog> {
  public readonly table = 'test_logs';
  public readonly identifierPrefix = 'test_';
}

function buildRepository() {
  const clickhouseService = {
    exec: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue({ data: [{ total: 0 }], rows: 1 }),
  };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const repository = new TestLogRepository(
    clickhouseService as unknown as ClickHouseService,
    logger as unknown as PinoLogger,
    testSchema,
    ['id'],
    {} as FeatureFlagsService
  );

  return { repository, clickhouseService };
}

describe('QueryBuilder', () => {
  describe('whereHas', () => {
    it('matches rows whose array column contains the value, passed as a parameter of the element type', async () => {
      const { repository, clickhouseService } = buildRepository();
      const where = new QueryBuilder<TestLog>({ environmentId: 'env_1' }).whereHas('tags', "a', 'b").build();

      await repository.count({ where });

      const [{ query, params }] = clickhouseService.query.mock.calls[0];
      expect(query).toContain(
        'WHERE environment_id = {param_0_environmentid:String} AND has(tags, {param_1_tags:String})'
      );
      expect(params).toEqual({ param_0_environmentid: 'env_1', param_1_tags: "a', 'b" });
    });

    it.each([
      ['tags) OR (1', 'Invalid column name format: tags) OR (1'],
      ['missing', "Column 'missing' does not exist in schema"],
    ])('rejects the column %s', async (column, message) => {
      const { repository, clickhouseService } = buildRepository();
      const where = new QueryBuilder<TestLog>({ environmentId: 'env_1' })
        .whereHas(column as keyof TestLog, 'a')
        .build();

      await expect(repository.count({ where })).rejects.toThrow(message);
      expect(clickhouseService.query).not.toHaveBeenCalled();
    });
  });

  it.each([
    {
      condition: 'IN on a scalar column',
      build: (builder: QueryBuilder<TestLog>) => builder.whereIn('id', ['a']),
      sql: 'id IN {param_1_id:Array(String)}',
    },
    {
      condition: 'hasAny on an array column',
      build: (builder: QueryBuilder<TestLog>) => builder.whereHasAny('tags', ['a']),
      sql: 'hasAny(tags, {param_1_tags:Array(String)})',
    },
  ])('passes the values of $condition as one Array parameter', async ({ build, sql }) => {
    const { repository, clickhouseService } = buildRepository();

    await repository.count({ where: build(new QueryBuilder<TestLog>({ environmentId: 'env_1' })).build() });

    expect(clickhouseService.query.mock.calls[0][0].query).toContain(sql);
  });
});
