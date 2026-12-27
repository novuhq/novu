import { Module } from '@nestjs/common';
import {
  AnalyticsService,
  createNestLoggingModuleOptions,
  DalServiceHealthIndicator,
  LoggerModule,
  QueuesModule,
  WebSocketsInMemoryProviderService,
} from '@novu/application-generic';
import { DalService, MessageRepository, NotificationRepository, SubscriberRepository } from '@novu/dal';

import { JobTopicNameEnum } from '@novu/shared';
import packageJson from '../../package.json';
import { env } from '../config/env';
import { SubscriberOnlineService } from './subscriber-online';
import { SubscriberSessionVerifier } from './subscriber-sessions';

const DAL_MODELS = [SubscriberRepository, NotificationRepository, MessageRepository];

const dalService = {
  provide: DalService,
  useFactory: async () => {
    const service = new DalService();
    await service.connect(String(env.MONGO_URL));

    return service;
  },
};

const analyticsService = {
  provide: AnalyticsService,
  useFactory: async () => {
    const service = new AnalyticsService(env.MIXPANEL_TOKEN);
    await service.initialize();

    return service;
  },
};

const PROVIDERS = [
  analyticsService,
  dalService,
  DalServiceHealthIndicator,
  SubscriberOnlineService,
  SubscriberSessionVerifier,
  WebSocketsInMemoryProviderService,
  ...DAL_MODELS,
];

@Module({
  imports: [
    LoggerModule.forRoot(
      createNestLoggingModuleOptions({
        serviceName: packageJson.name,
        version: packageJson.version,
      })
    ),
    QueuesModule.forRoot([JobTopicNameEnum.WEB_SOCKETS]),
  ],
  providers: [...PROVIDERS],
  exports: [...PROVIDERS, LoggerModule, QueuesModule],
})
export class SharedModule {}
