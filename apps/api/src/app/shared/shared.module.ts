import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import {
  AgentEmailInboxQuotaService,
  AuditLogService,
  analyticsService,
  CacheServiceHealthIndicator,
  ClickHouseBatchService,
  ClickHouseService,
  ComputeJobWaitDurationService,
  CreateExecutionDetails,
  cacheService,
  clickHouseBatchService,
  clickHouseService,
  createNestLoggingModuleOptions,
  DalServiceHealthIndicator,
  DeliveryTrendCountsRepository,
  ExecuteBridgeRequest,
  ExecuteFrameworkRequest,
  ExecuteStepResolverRequest,
  FeatureFlagsService,
  FilterRunIfDone,
  featureFlagsService,
  GetDecryptedSecretKey,
  HttpClientService,
  InMemoryLRUCacheService,
  InvalidateCacheService,
  LoggerModule,
  MetricsModule,
  NotificationPayloadService,
  PinoLogger,
  ProductionRoleService,
  QueuesModule,
  RequestLogRepository,
  RunFinalizer,
  SafeOutboundHttpService,
  SensitiveFieldsReader,
  StepRunV2Repository,
  StepRunV2Writer,
  SubscriberTokensRequirement,
  sensitiveFieldFilterProvider,
  storageService,
  TraceLogRepository,
  TraceRollupRepository,
  WorkflowRunCountRepository,
} from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  AgentRepository,
  AuditEventRepository,
  ChangeRepository,
  CommunityMemberRepository,
  CommunityOrganizationRepository,
  CommunityUserRepository,
  ControlValuesRepository,
  ConversationActivityRepository,
  DalService,
  DomainRepository,
  DomainRouteRepository,
  EnvironmentRepository,
  EnvironmentVariableRepository,
  ExecutionDetailsRepository,
  FeedRepository,
  IntegrationRepository,
  JobRepository,
  LayoutRepository,
  MemberRepository,
  MessageRepository,
  MessageTemplateRepository,
  NotificationGroupRepository,
  NotificationRepository,
  NotificationTemplateRepository,
  OrganizationRepository,
  PreferencesRepository,
  SubscriberRepository,
  TenantRepository,
  TopicRepository,
  TopicSubscribersRepository,
  UserRepository,
  WorkflowOverrideRepository,
} from '@novu/dal';
import { isClerkEnabled, JobTopicNameEnum } from '@novu/shared';
import packageJson from '../../../package.json';
import { ApiKeyRevocationService } from '../auth/api-key-revocation/api-key-revocation.service';
import { ActivityRetentionService } from './services/activity-retention.service';
import { CredentialsViewService } from './services/credentials-view.service';
import { NovuTokens } from './services/novu-tokens.service';
import { RequestLogSensitiveFields } from './services/request-log-sensitive-fields.service';
import { SubscriberSessionAuthStatsService } from './services/subscriber-session-auth-stats.service';
import { SubscriberSessionVerifier } from './services/subscriber-session-verifier.service';
import { getClientIp } from './utils/client-ip';

function getDynamicAuthProviders() {
  if (isClerkEnabled()) {
    const eeAuthPackage = require('@novu/ee-auth');

    return eeAuthPackage.injectEEAuthProviders();
  } else {
    const userRepositoryProvider = {
      provide: 'USER_REPOSITORY',
      useClass: CommunityUserRepository,
    };

    const memberRepositoryProvider = {
      provide: 'MEMBER_REPOSITORY',
      useClass: CommunityMemberRepository,
    };

    const organizationRepositoryProvider = {
      provide: 'ORGANIZATION_REPOSITORY',
      useClass: CommunityOrganizationRepository,
    };

    return [userRepositoryProvider, memberRepositoryProvider, organizationRepositoryProvider];
  }
}

const DAL_MODELS = [
  UserRepository,
  OrganizationRepository,
  CommunityOrganizationRepository,
  EnvironmentRepository,
  ExecutionDetailsRepository,
  NotificationTemplateRepository,
  SubscriberRepository,
  NotificationRepository,
  MessageRepository,
  MessageTemplateRepository,
  NotificationGroupRepository,
  MemberRepository,
  LayoutRepository,
  IntegrationRepository,
  ChangeRepository,
  JobRepository,
  FeedRepository,
  TopicRepository,
  TopicSubscribersRepository,
  TenantRepository,
  WorkflowOverrideRepository,
  ControlValuesRepository,
  PreferencesRepository,
  EnvironmentVariableRepository,
  AgentRepository,
  AgentIntegrationRepository,
  DomainRepository,
  DomainRouteRepository,
  AuditEventRepository,
  ConversationActivityRepository,
];

const dalService = {
  provide: DalService,
  useFactory: async () => {
    const service = new DalService();
    await service.connect(process.env.MONGO_URL || '.');

    return service;
  },
};

/*
 * Every secret-key API request writes a request log, so request logs get their own ClickHouse batch service.
 * Its token is private: the other analytics repositories take the batch service by class and keep writing
 * directly from the API.
 */
const REQUEST_LOG_BATCH_SERVICE = 'REQUEST_LOG_BATCH_SERVICE';

const requestLogRepository = {
  provide: RequestLogRepository,
  useFactory: (
    clickhouse: ClickHouseService,
    logger: PinoLogger,
    featureFlags: FeatureFlagsService,
    batchService: ClickHouseBatchService
  ) => new RequestLogRepository(clickhouse, logger, featureFlags, batchService),
  inject: [ClickHouseService, PinoLogger, FeatureFlagsService, REQUEST_LOG_BATCH_SERVICE],
};

const ANALYTICS_PROVIDERS = [
  // Repositories
  requestLogRepository,
  TraceLogRepository,
  StepRunV2Repository,
  WorkflowRunCountRepository,
  TraceRollupRepository,
  DeliveryTrendCountsRepository,

  // Services
  clickHouseService,
  { ...clickHouseBatchService, provide: REQUEST_LOG_BATCH_SERVICE },
  StepRunV2Writer,
  // Here for `isEnabled`, which snooze reads to date its unsnooze job. Runs end, and are finalized, in the worker.
  RunFinalizer,
];

const PROVIDERS = [
  ActivityRetentionService,
  // Here rather than in one module: every module that provides `GetApiKeys` needs it.
  ApiKeyRevocationService,
  AgentEmailInboxQuotaService,
  // The hook every config or access change calls; it does nothing unless @novu/ee-audit-logs is loaded.
  AuditLogService,
  CredentialsViewService,
  SensitiveFieldsReader,
  RequestLogSensitiveFields,
  SubscriberSessionAuthStatsService,
  SubscriberTokensRequirement,
  analyticsService,
  cacheService,
  CacheServiceHealthIndicator,
  ComputeJobWaitDurationService,
  dalService,
  DalServiceHealthIndicator,
  featureFlagsService,
  InMemoryLRUCacheService,
  InvalidateCacheService,
  NotificationPayloadService,
  ProductionRoleService,
  storageService,
  NovuTokens,
  SubscriberSessionVerifier,
  ...DAL_MODELS,
  CreateExecutionDetails,
  ExecuteBridgeRequest,
  ExecuteFrameworkRequest,
  ExecuteStepResolverRequest,
  GetDecryptedSecretKey,
  HttpClientService,
  SafeOutboundHttpService,
  // SENSITIVE_FIELD_FILTER: filters a run's and a conversation's stored copies; a no-op outside Enterprise.
  sensitiveFieldFilterProvider,
  FilterRunIfDone,
  ...ANALYTICS_PROVIDERS,
];

const IMPORTS = [
  MetricsModule,
  QueuesModule.forRoot([
    JobTopicNameEnum.WEB_SOCKETS,
    JobTopicNameEnum.WORKFLOW,
    JobTopicNameEnum.INBOUND_PARSE_MAIL,
    JobTopicNameEnum.STANDARD,
  ]),
  LoggerModule.forRoot(
    createNestLoggingModuleOptions({
      serviceName: packageJson.name,
      version: packageJson.version,
      silent: !!process.env.CI,
      // cfRay is the join key into Cloudflare's own logs for the same request.
      customProps: (req) => ({ clientIp: getClientIp(req), cfRay: req.headers['cf-ray'] }),
    })
  ),
];

if (process.env.NODE_ENV === 'test') {
  /**
   * This is here only because of the tests. These providers are available at AppModule level,
   * but since in tests we are often importing just the SharedModule and not the entire AppModule
   * we need to make sure these providers are available.
   *
   * TODO: modify tests to either import all services they need explicitly, or remove repositories from SharedModule,
   * and then import SharedModule + repositories explicitly.
   */
  PROVIDERS.push(...getDynamicAuthProviders());
  IMPORTS.push(
    JwtModule.register({
      secret: `${process.env.JWT_SECRET}`,
      signOptions: {
        expiresIn: 360000,
      },
    })
  );
}

@Module({
  imports: [...IMPORTS],
  providers: [...PROVIDERS],
  exports: [...PROVIDERS, LoggerModule, QueuesModule],
})
export class SharedModule {}
