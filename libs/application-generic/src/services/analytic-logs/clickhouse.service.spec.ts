import { Test } from '@nestjs/testing';
import { PinoLogger } from 'nestjs-pino';
import { ClickHouseClient, ClickHouseService } from './clickhouse.service';
import { ClickHouseBatchService } from './clickhouse-batch.service';

describe('ClickHouseService shutdown', () => {
  it('closes the client only after the batch service has flushed its buffered rows', async () => {
    const calls: string[] = [];
    const client = {
      insert: vi.fn(async () => {
        calls.push('insert');
      }),
      close: vi.fn(async () => {
        calls.push('close');
      }),
    };
    const clickhouseService = new ClickHouseService();
    Reflect.set(clickhouseService, '_client', client as unknown as ClickHouseClient);
    const logger = { setContext: vi.fn(), debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const module = await Test.createTestingModule({
      providers: [
        { provide: ClickHouseService, useValue: clickhouseService },
        { provide: PinoLogger, useValue: logger },
        {
          provide: ClickHouseBatchService,
          useFactory: (clickhouse: ClickHouseService, pinoLogger: PinoLogger) =>
            new ClickHouseBatchService(clickhouse, pinoLogger),
          inject: [ClickHouseService, PinoLogger],
        },
      ],
    }).compile();
    const app = module.createNestApplication();
    await app.init();

    module
      .get(ClickHouseBatchService)
      .add('requests_v2', { id: 'req_1' }, { maxBatchSize: 500, flushIntervalMs: 60_000 });
    await app.close();

    expect(calls).toEqual(['insert', 'close']);
  });
});
