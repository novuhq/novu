import { Module } from '@nestjs/common';
import {
  AgentEmailInboxQuotaService,
  analyticsService,
  BulkCreateExecutionDetails,
  ComputeJobWaitDurationService,
  CreateExecutionDetails,
  CreateNotificationJobs,
  CreateOrUpdateSubscriberUseCase,
  CreateTenant,
  cacheService,
  clickHouseBatchService,
  clickHouseService,
  createNestLoggingModuleOptions,
  DalServiceHealthIndicator,
  DigestFilterSteps,
  ExecuteBridgeRequest,
  ExecuteFrameworkRequest,
  ExecuteStepResolverRequest,
  featureFlagsService,
  GetDecryptedSecretKey,
  GetTenant,
  HttpClientService,
  InboundMailRequestLogger,
  InMemoryLRUCacheService,
  InvalidateCacheService,
  isBullMqEnabled,
  LoggerModule,
  MetricsModule,
  NotificationPayloadService,
  ProcessTenant,
  QueuesModule,
  RequestLogRepository,
  RunFinalizer,
  SafeOutboundHttpService,
  SensitiveFieldsReader,
  StepRunV2Repository,
  StepRunV2Writer,
  StepTemplateHydrationService,
  StorageHelperService,
  storageService,
  TraceLogRepository,
  TriggerAttachmentsService,
  UpdateSubscriber,
  UpdateSubscriberChannel,
  UpdateTenant,
  WorkflowRunService,
} from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  CommunityOrganizationRepository,
  ControlValuesRepository,
  DalService,
  EnvironmentRepository,
  EnvironmentVariableRepository,
  ExecutionDetailsRepository,
  IntegrationRepository,
  JobRepository,
  LayoutRepository,
  MessageRepository,
  MessageTemplateRepository,
  NotificationGroupRepository,
  NotificationRepository,
  NotificationTemplateRepository,
  SubscriberRepository,
  TenantRepository,
  TopicRepository,
  TopicSubscribersRepository,
  WorkflowOverrideRepository,
} from '@novu/dal';

import { JobTopicNameEnum } from '@novu/shared';
import packageJson from '../../../package.json';
import { env } from '../../config/env';
import { UNIQUE_WORKER_DEPENDENCIES } from '../../config/worker-init.config';
import { ActiveJobsMetricService } from '../workflow/services';

const DAL_MODELS = [
  AgentIntegrationRepository,
  CommunityOrganizationRepository,
  EnvironmentRepository,
  EnvironmentVariableRepository,
  ExecutionDetailsRepository,
  NotificationTemplateRepository,
  SubscriberRepository,
  NotificationRepository,
  MessageRepository,
  MessageTemplateRepository,
  NotificationGroupRepository,
  LayoutRepository,
  IntegrationRepository,
  JobRepository,
  TopicRepository,
  TopicSubscribersRepository,
  TenantRepository,
  WorkflowOverrideRepository,
  ControlValuesRepository,
];

const dalService = {
  provide: DalService,
  useFactory: async () => {
    const service = new DalService();
    const mongoUrl = env.MONGO_URL;

    if (!mongoUrl) {
      throw new Error('MONGO_URL is required to connect the worker to MongoDB');
    }

    await service.connect(mongoUrl);

    return service;
  },
};

const ANALYTICS_PROVIDERS = [
  // Repositories
  TraceLogRepository,
  StepRunV2Repository,
  RequestLogRepository,

  // Services
  StepRunV2Writer,
  // The final stage of a run whose jobs expire (IS_JOB_EXPIRY_ENABLED): confirms the final statuses, then dates the jobs.
  RunFinalizer,
  clickHouseService,
  clickHouseBatchService,
  WorkflowRunService,

  // Inbound mail logging (shared with apps/inbound-mail; worker only writes
  // terminal completion traces so the tenant resolver is not needed here).
  InboundMailRequestLogger,
];

const PROVIDERS = [
  AgentEmailInboxQuotaService,
  analyticsService,
  BulkCreateExecutionDetails,
  cacheService,
  ComputeJobWaitDurationService,
  CreateExecutionDetails,
  CreateNotificationJobs,
  CreateOrUpdateSubscriberUseCase,
  dalService,
  DalServiceHealthIndicator,
  DigestFilterSteps,
  featureFlagsService,
  InMemoryLRUCacheService,
  InvalidateCacheService,
  NotificationPayloadService,
  SensitiveFieldsReader,
  StepTemplateHydrationService,
  StorageHelperService,
  storageService,
  TriggerAttachmentsService,
  UpdateSubscriber,
  UpdateSubscriberChannel,
  UpdateTenant,
  GetTenant,
  CreateTenant,
  ProcessTenant,
  ...DAL_MODELS,
  /*
   * Queue-depth metrics are read off BullMQ counters, so the collector only
   * exists while BullMQ does. QueuesModule drops the ACTIVE_JOBS_METRIC
   * providers it depends on under the same condition.
   */
  ...(isBullMqEnabled() ? [ActiveJobsMetricService] : []),
  ExecuteBridgeRequest,
  ExecuteFrameworkRequest,
  ExecuteStepResolverRequest,
  GetDecryptedSecretKey,
  HttpClientService,
  SafeOutboundHttpService,
  ...ANALYTICS_PROVIDERS,
];

@Module({
  imports: [
    MetricsModule,
    QueuesModule.forRoot(
      UNIQUE_WORKER_DEPENDENCIES.length
        ? [JobTopicNameEnum.ACTIVE_JOBS_METRIC, ...UNIQUE_WORKER_DEPENDENCIES]
        : undefined
    ),
    LoggerModule.forRoot(
      createNestLoggingModuleOptions({
        serviceName: packageJson.name,
        version: packageJson.version,
      })
    ),
  ],
  providers: [...PROVIDERS],
  exports: [...PROVIDERS, LoggerModule, QueuesModule],
})
export class SharedModule {}
