import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  AnalyticsService,
  CreateOrUpdateSubscriberUseCase,
  createContextHash,
  createHash,
  FeatureFlagsService,
  GetSubscriberSchedule,
  PinoLogger,
  SelectIntegration,
  UpsertControlValuesUseCase,
} from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  CommunityUserRepository,
  ContextRepository,
  EnvironmentRepository,
  IntegrationRepository,
  MessageRepository,
  MessageTemplateRepository,
  NotificationTemplateRepository,
  PreferencesRepository,
} from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ChannelTypeEnum,
  EnvironmentTypeEnum,
  InAppProviderIdEnum,
  SeverityLevelEnum,
} from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { ApiKeyRevocationService } from '../../../auth/api-key-revocation/api-key-revocation.service';
import { AuthService } from '../../../auth/services/auth.service';
import { GenerateUniqueApiKey } from '../../../environments-v1/usecases/generate-unique-api-key/generate-unique-api-key.usecase';
import { CreateNovuIntegrations } from '../../../integrations/usecases/create-novu-integrations/create-novu-integrations.usecase';
import { KeylessAbuseGuardService } from '../../../keyless/keyless-abuse-guard.service';
import { GetOrganizationSettings } from '../../../organization/usecases/get-organization-settings/get-organization-settings.usecase';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import {
  SubscriberSessionAuthStatsService,
  SubscriberSessionSourceEnum,
} from '../../../shared/services/subscriber-session-auth-stats.service';
import { SubscriberSessionResponseDto } from '../../dtos/subscriber-session-response.dto';
import { NotificationsCount } from '../notifications-count/notifications-count.usecase';
import { UpdatePreferences } from '../update-preferences/update-preferences.usecase';
import { SessionCommand } from './session.command';
import { Session } from './session.usecase';

const mockIntegration = {
  _id: '_id',
  _environmentId: '_environmentId',
  _organizationId: '_organizationId',
  providerId: InAppProviderIdEnum.Novu,
  channel: ChannelTypeEnum.IN_APP,
  credentials: { hmac: true },
  active: true,
  name: 'In-App Integration',
  identifier: 'in-app-integration',
  primary: true,
  priority: 1,
  deleted: false,
  deletedAt: '',
  deletedBy: '',
};

const mockSeverityCounts = [
  { severity: SeverityLevelEnum.HIGH, count: 10 },
  { severity: SeverityLevelEnum.MEDIUM, count: 20 },
];

describe('Session', () => {
  let session: Session;
  let environmentRepository: sinon.SinonStubbedInstance<EnvironmentRepository>;
  let createSubscriber: sinon.SinonStubbedInstance<CreateOrUpdateSubscriberUseCase>;
  let authService: sinon.SinonStubbedInstance<AuthService>;
  let selectIntegration: sinon.SinonStubbedInstance<SelectIntegration>;
  let analyticsService: sinon.SinonStubbedInstance<AnalyticsService>;
  let notificationsCount: sinon.SinonStubbedInstance<NotificationsCount>;
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;
  let organizationRepository: sinon.SinonStubbedInstance<CommunityOrganizationRepository>;
  let communityOrganizationRepository: sinon.SinonStubbedInstance<CommunityOrganizationRepository>;
  let contextRepository: sinon.SinonStubbedInstance<ContextRepository>;
  let generateUniqueApiKey: sinon.SinonStubbedInstance<GenerateUniqueApiKey>;
  let createNovuIntegrationsUsecase: sinon.SinonStubbedInstance<CreateNovuIntegrations>;
  let communityUserRepository: sinon.SinonStubbedInstance<CommunityUserRepository>;
  let notificationTemplateRepository: sinon.SinonStubbedInstance<NotificationTemplateRepository>;
  let messageTemplateRepository: sinon.SinonStubbedInstance<MessageTemplateRepository>;
  let preferencesRepository: sinon.SinonStubbedInstance<PreferencesRepository>;
  let upsertControlValuesUseCase: sinon.SinonStubbedInstance<UpsertControlValuesUseCase>;
  let getOrganizationSettingsUsecase: sinon.SinonStubbedInstance<GetOrganizationSettings>;
  let logger: sinon.SinonStubbedInstance<PinoLogger>;
  let featureFlagsService: sinon.SinonStubbedInstance<FeatureFlagsService>;
  let messageRepository: sinon.SinonStubbedInstance<MessageRepository>;
  let getSubscriberSchedule: sinon.SinonStubbedInstance<GetSubscriberSchedule>;
  let updatePreferencesUsecase: sinon.SinonStubbedInstance<UpdatePreferences>;
  let keylessAbuseGuard: sinon.SinonStubbedInstance<KeylessAbuseGuardService>;
  let subscriberSessionAuthStatsService: sinon.SinonStubbedInstance<SubscriberSessionAuthStatsService>;
  let apiKeyRevocationService: sinon.SinonStubbedInstance<ApiKeyRevocationService>;

  beforeEach(() => {
    environmentRepository = sinon.createStubInstance(EnvironmentRepository);
    createSubscriber = sinon.createStubInstance(CreateOrUpdateSubscriberUseCase);
    authService = sinon.createStubInstance(AuthService);
    selectIntegration = sinon.createStubInstance(SelectIntegration);
    analyticsService = sinon.createStubInstance(AnalyticsService);
    notificationsCount = sinon.createStubInstance(NotificationsCount);
    integrationRepository = sinon.createStubInstance(IntegrationRepository);
    organizationRepository = sinon.createStubInstance(CommunityOrganizationRepository);
    communityOrganizationRepository = sinon.createStubInstance(CommunityOrganizationRepository);
    contextRepository = sinon.createStubInstance(ContextRepository);
    generateUniqueApiKey = sinon.createStubInstance(GenerateUniqueApiKey);
    createNovuIntegrationsUsecase = sinon.createStubInstance(CreateNovuIntegrations);
    communityUserRepository = sinon.createStubInstance(CommunityUserRepository);
    notificationTemplateRepository = sinon.createStubInstance(NotificationTemplateRepository);
    messageTemplateRepository = sinon.createStubInstance(MessageTemplateRepository);
    preferencesRepository = sinon.createStubInstance(PreferencesRepository);
    upsertControlValuesUseCase = sinon.createStubInstance(UpsertControlValuesUseCase);
    getOrganizationSettingsUsecase = sinon.createStubInstance(GetOrganizationSettings);
    logger = sinon.createStubInstance(PinoLogger);
    featureFlagsService = sinon.createStubInstance(FeatureFlagsService);
    messageRepository = sinon.createStubInstance(MessageRepository);
    getSubscriberSchedule = sinon.createStubInstance(GetSubscriberSchedule);
    updatePreferencesUsecase = sinon.createStubInstance(UpdatePreferences);
    keylessAbuseGuard = sinon.createStubInstance(KeylessAbuseGuardService);
    subscriberSessionAuthStatsService = sinon.createStubInstance(SubscriberSessionAuthStatsService);
    apiKeyRevocationService = sinon.createStubInstance(ApiKeyRevocationService);
    apiKeyRevocationService.getSigningKeys.callsFake(async ({ apiKeys }) => apiKeys.map((apiKey) => apiKey.key));

    session = new Session(
      environmentRepository as any,
      createSubscriber as any,
      authService as any,
      selectIntegration as any,
      analyticsService as any,
      notificationsCount as any,
      integrationRepository as any,
      organizationRepository as any,
      communityOrganizationRepository as any,
      contextRepository as any,
      generateUniqueApiKey as any,
      createNovuIntegrationsUsecase as any,
      communityUserRepository as any,
      notificationTemplateRepository as any,
      messageTemplateRepository as any,
      messageRepository as any,
      preferencesRepository as any,
      upsertControlValuesUseCase as any,
      getOrganizationSettingsUsecase as any,
      logger as any,
      featureFlagsService as any,
      getSubscriberSchedule as any,
      updatePreferencesUsecase as any,
      keylessAbuseGuard as any,
      subscriberSessionAuthStatsService as any,
      apiKeyRevocationService as any,
      sinon.createStubInstance(NovuTokens) as any,
      { isRequired: async () => false } as any
    );

    messageRepository.getCountBySeverity.resolves(mockSeverityCounts);
  });

  it('should set isDevelopmentMode to false for live (prod type) environment regardless of display name', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: { subscriberId: 'subscriber-id' },
        subscriberHash: 'hash',
      },
    };

    const environment = {
      _id: 'env-id',
      _organizationId: 'org-id',
      name: 'Third environment',
      type: EnvironmentTypeEnum.PROD,
      apiKeys: [{ key: 'api-key' }],
    };
    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const subscriber = { _id: 'subscriber-id' };
    const notificationCount = { data: [{ count: 0, filter: {} }] };
    const token = 'token';

    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    organizationRepository.findById.resolves(organization as any);
    selectIntegration.execute.resolves({ integration: { ...mockIntegration, credentials: { hmac: false } } });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });

    const response: SubscriberSessionResponseDto = await session.execute(command);

    expect(response.isDevelopmentMode).to.equal(false);
  });

  it('should fall back to legacy name check when environment type is unset', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: { subscriberId: 'subscriber-id' },
        subscriberHash: 'hash',
      },
    };

    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const subscriber = { _id: 'subscriber-id' };
    const notificationCount = { data: [{ count: 0, filter: {} }] };
    const token = 'token';

    const legacyProdNamed = {
      _id: 'env-id',
      _organizationId: 'org-id',
      name: 'Production',
      apiKeys: [{ key: 'api-key' }],
    };

    environmentRepository.findEnvironmentByIdentifier.resolves(legacyProdNamed as any);
    organizationRepository.findById.resolves(organization as any);
    selectIntegration.execute.resolves({ integration: { ...mockIntegration, credentials: { hmac: false } } });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });

    const prodResponse: SubscriberSessionResponseDto = await session.execute(command);
    expect(prodResponse.isDevelopmentMode).to.equal(false);

    const legacyDevNamed = { ...legacyProdNamed, name: 'Staging' };
    environmentRepository.findEnvironmentByIdentifier.resolves(legacyDevNamed as any);

    const devResponse: SubscriberSessionResponseDto = await session.execute(command);
    expect(devResponse.isDevelopmentMode).to.equal(true);
  });

  it('should throw an error if the environment is not found', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'invalid-app-id',
        subscriber: {
          subscriberId: 'subscriber-id',
        },
      },
    };

    environmentRepository.findEnvironmentByIdentifier.resolves(null);

    try {
      await session.execute(command);
    } catch (error) {
      expect(error).to.be.instanceOf(BadRequestException);
      expect(error.message).to.equal('Please provide a valid application identifier');
    }
  });

  it('should throw an error if the in-app integration is not found', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: {
          subscriberId: 'subscriber-id',
        },
      },
    };

    environmentRepository.findEnvironmentByIdentifier.resolves({
      _id: 'env-id',
      _organizationId: 'org-id',
      apiKeys: [{ key: 'api-key', _userId: 'user-id' }],
    } as any);
    selectIntegration.execute.resolves(undefined);

    try {
      await session.execute(command);
    } catch (error) {
      expect(error).to.be.instanceOf(NotFoundException);
      expect(error.message).to.equal('The active in-app integration could not be found');
    }
  });

  it('should validate HMAC encryption and return the session response', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: {
          subscriberId: 'subscriber-id',
        },
        subscriberHash: createHash('api-key', 'subscriber-id') as string,
      },
    };
    const subscriber = { _id: 'subscriber-id' };
    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const notificationCount = { data: [{ count: 10, filter: {} }] };
    const token = 'token';

    environmentRepository.findEnvironmentByIdentifier.resolves({
      _id: 'env-id',
      _organizationId: 'org-id',
      apiKeys: [{ key: 'api-key', _userId: 'user-id' }],
      name: 'Development',
    } as any);
    organizationRepository.findById.resolves(organization as any);
    selectIntegration.execute.resolves({ integration: mockIntegration });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });

    const response = await session.execute(command);
    expect(response.token).to.equal(token);

    const wrongHash = { ...command, requestData: { ...command.requestData, subscriberHash: 'hash' } };
    try {
      await session.execute(wrongHash);
      expect.fail('Expected BadRequestException');
    } catch (error) {
      expect(error).to.be.instanceOf(BadRequestException);
      expect(error.message).to.equal('Please provide a valid HMAC hash');
    }
  });

  it('should not accept a subscriber hash signed with a key the revocation policy stops from signing', async () => {
    const environment = {
      _id: 'env-id',
      _organizationId: 'org-id',
      apiKeys: [{ key: 'api-key', _userId: 'user-id' }],
      name: 'Development',
    };
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: { subscriberId: 'subscriber-id' },
        subscriberHash: createHash('api-key', 'subscriber-id') as string,
      },
    };

    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    organizationRepository.findById.resolves({ _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE } as any);
    createSubscriber.execute.resolves({ _id: 'subscriber-id' } as any);
    notificationsCount.execute.resolves({ data: [{ count: 0, filter: {} }] });
    authService.getSubscriberWidgetToken.resolves('token');
    getOrganizationSettingsUsecase.execute.resolves({ removeNovuBranding: false, defaultLocale: 'en_US' });
    apiKeyRevocationService.getSigningKeys.resolves([]);

    selectIntegration.execute.resolves({ integration: mockIntegration });
    try {
      await session.execute(command);
      expect.fail('Expected BadRequestException');
    } catch (error) {
      expect(error).to.be.instanceOf(BadRequestException);
      expect(error.message).to.equal('Please provide a valid HMAC hash');
    }

    // Recorded before the rejection, with the keys the session accepted, so the old key's use can be counted.
    expect(apiKeyRevocationService.recordOldKeySubscriberHash.firstCall.args[0]).to.deep.equal({
      organizationId: 'org-id',
      environmentId: 'env-id',
      apiKeys: environment.apiKeys,
      signingKeys: [],
      subscriberId: 'subscriber-id',
      subscriberHash: command.requestData.subscriberHash,
      source: SubscriberSessionSourceEnum.INBOX,
    });

    // Without HMAC enforcement the session still opens, but the hash no longer lets it update the subscriber.
    selectIntegration.execute.resolves({ integration: { ...mockIntegration, credentials: { hmac: false } } });
    await session.execute(command);

    expect(createSubscriber.execute.lastCall.args[0].allowUpdate).to.equal(false);
    expect(apiKeyRevocationService.getSigningKeys.firstCall.args[0]).to.deep.equal({
      organizationId: 'org-id',
      environmentId: 'env-id',
      apiKeys: environment.apiKeys,
    });
  });

  it('should return correct removeNovuBranding value when set on the organization', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: {
          subscriberId: 'subscriber-id',
        },
        subscriberHash: 'hash',
      },
    };
    const subscriber = { _id: 'subscriber-id' };
    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const environment = { _id: 'env-id', _organizationId: 'org-id', name: 'env-name', apiKeys: [{ key: 'api-key' }] };
    const notificationCount = { data: [{ count: 10, filter: {} }] };
    const token = 'token';

    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    organizationRepository.findById.resolves(organization as any);
    selectIntegration.execute.resolves({ integration: { ...mockIntegration, credentials: { hmac: false } } });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);

    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });
    const response: SubscriberSessionResponseDto = await session.execute(command);
    expect(response.removeNovuBranding).to.equal(false);

    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: true,
      defaultLocale: 'en_US',
    });
    const responseWithRemoveNovuBranding: SubscriberSessionResponseDto = await session.execute(command);
    expect(responseWithRemoveNovuBranding.removeNovuBranding).to.equal(true);
  });

  it('should create a subscriber and return the session response', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: {
          subscriberId: 'subscriber-id',
        },
        subscriberHash: 'hash',
      },
      origin: 'origin',
    };

    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const environment = { _id: 'env-id', _organizationId: 'org-id', name: 'env-name', apiKeys: [{ key: 'api-key' }] };
    const integration = { ...mockIntegration, credentials: { hmac: false } };
    const subscriber = { _id: 'subscriber-id' };
    const notificationCount = { data: [{ count: 10, filter: {} }] };
    const token = 'token';

    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    selectIntegration.execute.resolves({ integration });
    organizationRepository.findById.resolves(organization as any);
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });

    const response: SubscriberSessionResponseDto = await session.execute(command);

    expect(response.token).to.equal(token);
    expect(response.unreadCount.total).to.equal(notificationCount.data[0].count);
    expect(response.unreadCount.severity[SeverityLevelEnum.HIGH]).to.equal(mockSeverityCounts[0].count);
    expect(response.unreadCount.severity[SeverityLevelEnum.MEDIUM]).to.equal(mockSeverityCounts[1].count);
    expect(response.unreadCount.severity[SeverityLevelEnum.LOW]).to.equal(0);
    expect(response.unreadCount.severity[SeverityLevelEnum.NONE]).to.equal(0);
  });

  it('should return the correct maxSnoozeDurationHours value for different service levels', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: { subscriberId: 'subscriber-id' },
        subscriberHash: 'hash',
      },
    };

    const environment = { _id: 'env-id', _organizationId: 'org-id', name: 'env-name', apiKeys: [{ key: 'api-key' }] };
    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const integration = { ...mockIntegration, credentials: { hmac: false } };
    const subscriber = { _id: 'subscriber-id' };
    const notificationCount = { data: [{ count: 10, filter: {} }] };
    const token = 'token';

    organizationRepository.findById.resolves(organization as any);
    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    selectIntegration.execute.resolves({ integration });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });

    // FREE plan should have 24 hours max snooze duration
    organizationRepository.findById.resolves({ apiServiceLevel: ApiServiceLevelEnum.FREE } as any);
    const freeResponse: SubscriberSessionResponseDto = await session.execute(command);
    expect(freeResponse.maxSnoozeDurationHours).to.equal(24);

    // PRO plan should have 90 days max snooze duration
    organizationRepository.findById.resolves({ apiServiceLevel: ApiServiceLevelEnum.PRO } as any);
    const proResponse: SubscriberSessionResponseDto = await session.execute(command);
    expect(proResponse.maxSnoozeDurationHours).to.equal(90 * 24);

    // BUSINESS/TEAM plan should have 90 days max snooze duration
    organizationRepository.findById.resolves({ apiServiceLevel: ApiServiceLevelEnum.BUSINESS } as any);
    const businessResponse: SubscriberSessionResponseDto = await session.execute(command);
    expect(businessResponse.maxSnoozeDurationHours).to.equal(90 * 24);

    // ENTERPRISE plan should have 90 days max snooze duration
    organizationRepository.findById.resolves({ apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE } as any);
    const enterpriseResponse: SubscriberSessionResponseDto = await session.execute(command);
    expect(enterpriseResponse.maxSnoozeDurationHours).to.equal(90 * 24);
  });

  it('should upsert contexts and return contextKeys when context is provided', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: { subscriberId: 'subscriber-id' },
        context: { teamId: 'team-123', projectId: 'project-456' },
      },
    };

    const environment = {
      _id: 'env-id',
      _organizationId: 'org-id',
      name: 'env-name',
      apiKeys: [{ key: 'api-key' }],
    };
    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const subscriber = { _id: 'subscriber-id' };
    const notificationCount = { data: [{ count: 10, filter: {} }] };
    const token = 'token';
    const mockContexts = [{ key: 'projectId:project-456' }, { key: 'teamId:team-123' }];

    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    organizationRepository.findById.resolves(organization as any);
    selectIntegration.execute.resolves({ integration: { ...mockIntegration, credentials: { hmac: false } } });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });
    featureFlagsService.getFlag.resolves(true);
    contextRepository.findOrCreateContextsFromPayload.resolves(mockContexts as any);

    const response: SubscriberSessionResponseDto = await session.execute(command);

    expect(contextRepository.findOrCreateContextsFromPayload.calledOnce).to.be.true;
    expect(
      contextRepository.findOrCreateContextsFromPayload.calledWith(
        environment._id,
        environment._organizationId,
        command.requestData.context
      )
    ).to.be.true;

    expect(response.contextKeys).to.deep.equal(['projectId:project-456', 'teamId:team-123']);
  });

  it('should validate context HMAC when HMAC is enabled and context is provided', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: { subscriberId: 'subscriber-id' },
        subscriberHash: createHash('api-key', 'subscriber-id') as string,
        context: { teamId: 'team-123' },
        contextHash: createContextHash('api-key', { teamId: 'team-123' }) as string,
      },
    };

    const environment = {
      _id: 'env-id',
      _organizationId: 'org-id',
      name: 'env-name',
      apiKeys: [{ key: 'api-key' }],
    };
    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const subscriber = { _id: 'subscriber-id' };
    const notificationCount = { data: [{ count: 10, filter: {} }] };
    const token = 'token';
    const mockContexts = [{ key: 'teamId:team-123' }];

    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    organizationRepository.findById.resolves(organization as any);
    selectIntegration.execute.resolves({ integration: mockIntegration });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });
    featureFlagsService.getFlag.resolves(true);
    contextRepository.findOrCreateContextsFromPayload.resolves(mockContexts as any);

    const response = await session.execute(command);
    expect(response.contextKeys).to.deep.equal(['teamId:team-123']);

    const wrongContextHash = { ...command, requestData: { ...command.requestData, contextHash: 'context-hash' } };
    try {
      await session.execute(wrongContextHash);
      expect.fail('Expected BadRequestException');
    } catch (error) {
      expect(error).to.be.instanceOf(BadRequestException);
      expect(error.message).to.equal('Please provide a valid context HMAC hash');
    }
  });

  it('should return empty contextKeys array when no context is provided', async () => {
    const command: SessionCommand = {
      requestData: {
        applicationIdentifier: 'app-id',
        subscriber: { subscriberId: 'subscriber-id' },
      },
    };

    const environment = {
      _id: 'env-id',
      _organizationId: 'org-id',
      name: 'env-name',
      apiKeys: [{ key: 'api-key' }],
    };
    const organization = { _id: 'org-id', apiServiceLevel: ApiServiceLevelEnum.FREE };
    const subscriber = { _id: 'subscriber-id' };
    const notificationCount = { data: [{ count: 10, filter: {} }] };
    const token = 'token';

    environmentRepository.findEnvironmentByIdentifier.resolves(environment as any);
    organizationRepository.findById.resolves(organization as any);
    selectIntegration.execute.resolves({ integration: { ...mockIntegration, credentials: { hmac: false } } });
    createSubscriber.execute.resolves(subscriber as any);
    notificationsCount.execute.resolves(notificationCount);
    authService.getSubscriberWidgetToken.resolves(token);
    getOrganizationSettingsUsecase.execute.resolves({
      removeNovuBranding: false,
      defaultLocale: 'en_US',
    });
    featureFlagsService.getFlag.resolves(true);

    const response: SubscriberSessionResponseDto = await session.execute(command);

    expect(contextRepository.findOrCreateContextsFromPayload.called).to.be.false;

    expect(response.contextKeys).to.deep.equal([]);
  });
});
