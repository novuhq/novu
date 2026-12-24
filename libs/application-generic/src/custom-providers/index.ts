import { DalService } from '@novu/dal';
import { PinoLogger } from 'nestjs-pino';
import { env } from '../config/env';
import {
  AnalyticsService,
  CacheInMemoryProviderService,
  CacheService,
  ClickHouseBatchService,
  ClickHouseService,
  FeatureFlagsService,
  QueueBaseService,
} from '../services';

export const featureFlagsService = {
  provide: FeatureFlagsService,
  useFactory: async (): Promise<FeatureFlagsService> => {
    const instance = new FeatureFlagsService();
    await instance.initialize();

    return instance;
  },
};

export const cacheInMemoryProviderService = {
  provide: CacheInMemoryProviderService,
  useFactory: (): CacheInMemoryProviderService => {
    return new CacheInMemoryProviderService();
  },
};

export const cacheService = {
  provide: CacheService,
  useFactory: async (): Promise<CacheService> => {
    const factoryCacheInMemoryProviderService = cacheInMemoryProviderService.useFactory();

    const service = new CacheService(factoryCacheInMemoryProviderService);

    await service.initialize();

    return service;
  },
};

export const dalService = {
  provide: DalService,
  useFactory: async () => {
    const service = new DalService();
    await service.connect(String(env.MONGO_URL));

    return service;
  },
};

export const analyticsService = {
  provide: AnalyticsService,
  useFactory: async () => {
    const service = new AnalyticsService(env.MIXPANEL_TOKEN);
    await service.initialize();

    return service;
  },
};

export const clickHouseService = {
  provide: ClickHouseService,
  useFactory: async () => {
    const service = new ClickHouseService();
    await service.init();

    return service;
  },
};

export const clickHouseBatchService = {
  provide: ClickHouseBatchService,
  useFactory: async (clickhouseService: ClickHouseService, logger: PinoLogger, queueServices?: QueueBaseService[]) => {
    return new ClickHouseBatchService(clickhouseService, logger, queueServices || []);
  },
  inject: [ClickHouseService, PinoLogger, { token: 'BULLMQ_LIST', optional: true }],
};
