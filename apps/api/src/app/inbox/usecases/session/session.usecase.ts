import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AnalyticsService,
  areNovuManagedClaudeCredentialsSet,
  CreateOrUpdateSubscriberCommand,
  CreateOrUpdateSubscriberUseCase,
  encryptApiKey,
  FeatureFlagsService,
  GetSubscriberSchedule,
  GetSubscriberScheduleCommand,
  generateTimestampHex,
  LogDecorator,
  PinoLogger,
  SelectIntegration,
  SelectIntegrationCommand,
  SubscriberTokensRequirement,
  shortId,
  UpsertControlValuesCommand,
  UpsertControlValuesUseCase,
} from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  CommunityUserRepository,
  ContextRepository,
  EnvironmentEntity,
  EnvironmentRepository,
  IntegrationEntity,
  IntegrationRepository,
  MessageRepository,
  MessageTemplateRepository,
  NotificationTemplateRepository,
  PreferencesRepository,
  SubscriberEntity,
} from '@novu/dal';
import {
  ApiServiceLevelEnum,
  ChannelTypeEnum,
  ContextPayload,
  ControlValuesLevelEnum,
  CustomDataType,
  EnvironmentEnum,
  EnvironmentTypeEnum,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsNumber,
  INBOX_THEME_REPORT_WINDOW_MS,
  InAppProviderIdEnum,
  PreferenceLevelEnum,
  PreferencesTypeEnum,
  ResourceOriginEnum,
  ResourceTypeEnum,
  Schedule,
  StepTypeEnum,
  SubscriberSessionAuthMethodEnum,
} from '@novu/shared';
import { ApiKeyRevocationService } from '../../../auth/api-key-revocation/api-key-revocation.service';
import { AuthService } from '../../../auth/services/auth.service';
import { EnvironmentResponseDto } from '../../../environments-v1/dtos/environment-response.dto';
import { GenerateUniqueApiKey } from '../../../environments-v1/usecases/generate-unique-api-key/generate-unique-api-key.usecase';
import { CreateNovuIntegrationsCommand } from '../../../integrations/usecases/create-novu-integrations/create-novu-integrations.command';
import { CreateNovuIntegrations } from '../../../integrations/usecases/create-novu-integrations/create-novu-integrations.usecase';
import { KeylessAbuseGuardService } from '../../../keyless/keyless-abuse-guard.service';
import { GetOrganizationSettingsCommand } from '../../../organization/usecases/get-organization-settings/get-organization-settings.command';
import { GetOrganizationSettings } from '../../../organization/usecases/get-organization-settings/get-organization-settings.usecase';
import { ScheduleDto } from '../../../shared/dtos/schedule';
import { isHmacValidForAnyKey } from '../../../shared/helpers/is-valid-hmac';
import {
  NovuTokens,
  SubscriberLoginProfile,
  SubscriberTokenScopeEnum,
} from '../../../shared/services/novu-tokens.service';
import {
  SubscriberSessionAuthStatsService,
  SubscriberSessionSourceEnum,
} from '../../../shared/services/subscriber-session-auth-stats.service';
import { assertSubscriberTokensEnabled } from '../../../shared/utils/assert-subscriber-tokens-enabled';
import { subscriberTokenRequiredForInboxSession } from '../../../shared/utils/subscriber-token-required.error';
import { SubscriberDto, SubscriberSessionRequestDto } from '../../dtos/subscriber-session-request.dto';
import { SubscriberSessionResponseDto } from '../../dtos/subscriber-session-response.dto';
import {
  AnalyticsEventsEnum,
  KEYLESS_ENVIRONMENT_PREFIX,
  KEYLESS_SUBSCRIBER_ID,
  KEYLESS_WORKFLOW_IDENTIFIER,
} from '../../utils';
import { validateContextHmacEncryption, validateHmacEncryption } from '../../utils/encryption';
import { isKeylessEnvironmentExpired } from '../../utils/keyless-expiry';
import { NotificationsCountCommand } from '../notifications-count/notifications-count.command';
import { NotificationsCount } from '../notifications-count/notifications-count.usecase';
import { UpdatePreferencesCommand } from '../update-preferences/update-preferences.command';
import { UpdatePreferences } from '../update-preferences/update-preferences.usecase';
import { SessionCommand } from './session.command';
import {
  parseSubscriberLoginGrant,
  signTokenSession,
  subscriberTokenExpiredError,
  subscriberTokenInvalidError,
} from './token-session';

const ALLOWED_ORIGINS_REGEX = new RegExp(process.env.FRONT_BASE_URL || '');

/**
 * The session that connects the Inbox is asked for the theme, and so are the later sessions of the same subscriber
 * within the report window. `integration` is as it was read before this session: not connected on the first one.
 */
export function isThemeWanted({
  integration,
  subscriberId,
  now,
}: {
  integration: Pick<IntegrationEntity, 'connected' | 'firstConnection'>;
  subscriberId: string;
  now: number;
}): boolean {
  if (!integration.connected) return true;

  const { firstConnection } = integration;
  if (!firstConnection?.connectedAt || firstConnection.subscriberId !== subscriberId) return false;

  return now - new Date(firstConnection.connectedAt).getTime() < INBOX_THEME_REPORT_WINDOW_MS;
}
const MAX_NOTIFICATIONS_COUNT = 100;

type SessionAuth =
  | { method: SubscriberSessionAuthMethodEnum.HMAC | SubscriberSessionAuthMethodEnum.NONE }
  | { method: SubscriberSessionAuthMethodEnum.TOKEN; expiresAt: number; scope: SubscriberTokenScopeEnum[] };

/** What a sign-in reveals about itself, piece by piece. Never the token, the hash or the subscriber. */
export type SessionSignInFacts = {
  organizationId?: string;
  environmentId?: string;
  environmentType?: EnvironmentTypeEnum;
  subscriberAuthMethod?: SubscriberSessionAuthMethodEnum;
};

export type SessionSignInReporter = (facts: SessionSignInFacts) => void;

function environmentOf(environment: EnvironmentEntity): SessionSignInFacts {
  return {
    organizationId: environment._organizationId,
    environmentId: environment._id,
    environmentType: environment.type,
  };
}

interface SessionIdentity {
  environment: EnvironmentEntity;
  inAppIntegration: IntegrationEntity;
  subscriber: { subscriberId: string } & SubscriberLoginProfile;
  context?: ContextPayload;
  auth: SessionAuth;
}

@Injectable()
export class Session {
  private readonly KEYLESS_ENVIRONMENT_PREFIX = KEYLESS_ENVIRONMENT_PREFIX;

  constructor(
    private environmentRepository: EnvironmentRepository,
    private createSubscriber: CreateOrUpdateSubscriberUseCase,
    private authService: AuthService,
    private selectIntegration: SelectIntegration,
    private analyticsService: AnalyticsService,
    private notificationsCount: NotificationsCount,
    private integrationRepository: IntegrationRepository,
    private organizationRepository: CommunityOrganizationRepository,
    private contextRepository: ContextRepository,
    private generateUniqueApiKey: GenerateUniqueApiKey,
    private createNovuIntegrationsUsecase: CreateNovuIntegrations,
    private communityUserRepository: CommunityUserRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private messageTemplateRepository: MessageTemplateRepository,
    private messageRepository: MessageRepository,
    private preferencesRepository: PreferencesRepository,
    private upsertControlValuesUseCase: UpsertControlValuesUseCase,
    private getOrganizationSettingsUsecase: GetOrganizationSettings,
    private logger: PinoLogger,
    private featureFlagsService: FeatureFlagsService,
    private getSubscriberSchedule: GetSubscriberSchedule,
    private updatePreferencesUsecase: UpdatePreferences,
    private keylessAbuseGuard: KeylessAbuseGuardService,
    private subscriberSessionAuthStatsService: SubscriberSessionAuthStatsService,
    private apiKeyRevocationService: ApiKeyRevocationService,
    private novuTokens: NovuTokens,
    private subscriberTokensRequirement: SubscriberTokensRequirement
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * `report` hears what is known about the sign-in as soon as it is known: the environment once it is loaded, and how
   * the subscriber proved who they are once that is checked. A sign-in refused after the environment loaded has
   * already reported it.
   */
  @LogDecorator()
  async execute(
    command: SessionCommand,
    report: SessionSignInReporter = () => {}
  ): Promise<SubscriberSessionResponseDto> {
    const { subscriberToken } = command.requestData;
    const { environment, inAppIntegration, subscriber, context, auth } = subscriberToken
      ? await this.resolveTokenIdentity(subscriberToken, command.requestData.applicationIdentifier, report)
      : await this.resolveHashIdentity(command, report);
    report({ subscriberAuthMethod: auth.method });

    const contextKeys = await this.resolveContexts(environment._id, environment._organizationId, context);

    const subscriberEntity = await this.createSubscriber.execute(
      CreateOrUpdateSubscriberCommand.create({
        environmentId: environment._id,
        organizationId: environment._organizationId,
        subscriberId: subscriber.subscriberId,
        firstName: subscriber.firstName,
        lastName: subscriber.lastName,
        phone: subscriber.phone,
        email: subscriber.email,
        avatar: subscriber.avatar,
        locale: subscriber.locale,
        data: subscriber.data,
        timezone: subscriber.timezone,
        allowUpdate:
          auth.method === SubscriberSessionAuthMethodEnum.HMAC || auth.method === SubscriberSessionAuthMethodEnum.TOKEN,
      })
    );

    const { data } = await this.notificationsCount.execute(
      NotificationsCountCommand.create({
        organizationId: environment._organizationId,
        environmentId: environment._id,
        subscriberId: subscriber.subscriberId,
        filters: [{ read: false, snoozed: false }],
        subscriber: subscriberEntity,
        contextKeys,
      })
    );
    const [{ count: totalUnreadCount }] = data;

    // get severity-based unread counts
    const severityCounts = await this.messageRepository.getCountBySeverity(
      environment._id,
      subscriberEntity._id,
      ChannelTypeEnum.IN_APP,
      { read: false, snoozed: false },
      { limit: MAX_NOTIFICATIONS_COUNT },
      contextKeys
    );

    const unreadCount: SubscriberSessionResponseDto['unreadCount'] = {
      total: totalUnreadCount,
      severity: {
        high: 0,
        medium: 0,
        low: 0,
        none: 0,
      },
    };

    for (const { severity, count } of severityCounts) {
      if (severity in unreadCount.severity) {
        unreadCount.severity[severity] = count;
      }
    }

    const [token, organization] = await Promise.all([
      auth.method === SubscriberSessionAuthMethodEnum.TOKEN
        ? signTokenSession(this.novuTokens, subscriberEntity, {
            contextKeys,
            expiresAt: auth.expiresAt,
            scope: auth.scope,
          })
        : this.authService.getSubscriberWidgetToken(subscriberEntity, contextKeys),
      this.organizationRepository.findById(environment._organizationId),
    ]);

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    const schedulePromise = this.createDefaultSchedule({
      environment,
      defaultSchedule: command.requestData.defaultSchedule,
      subscriber: subscriberEntity,
      contextKeys,
    });

    const [{ removeNovuBranding }, maxSnoozeDurationHours, schedule] = await Promise.all([
      this.getOrganizationSettingsUsecase.execute(
        GetOrganizationSettingsCommand.create({
          organizationId: environment._organizationId,
          organization,
        })
      ),
      this.getMaxSnoozeDurationHours(organization.apiServiceLevel),
      schedulePromise,
    ]);

    /**
     * We want to prevent the playground inbox demo from marking the integration as connected
     * And only treat the real customer domain or local environment as valid origins
     */
    const isOriginFromNovu = ALLOWED_ORIGINS_REGEX.test(command.origin ?? '');
    if (!isOriginFromNovu && !inAppIntegration.connected) {
      this.analyticsService.mixpanelTrack(AnalyticsEventsEnum.INBOX_CONNECTED, '', {
        _organization: environment._organizationId,
        environmentName: environment.name,
      });

      await this.integrationRepository.updateOne(
        {
          _id: inAppIntegration._id,
          _organizationId: environment._organizationId,
          _environmentId: environment._id,
          // Two first sessions can get here together. Only one of them saves the connection.
          connected: { $ne: true },
        },
        {
          $set: {
            connected: true,
            // Who connected and from where: the agent setup sends the first notification to this subscriber.
            firstConnection: {
              subscriberId: subscriberEntity.subscriberId,
              _subscriberId: subscriberEntity._id,
              ...(command.origin ? { origin: command.origin } : {}),
              contextKeys,
              connectedAt: new Date(),
            },
          },
        }
      );
    }

    // The app that connected the Inbox reports its look for a day, so the setup screen can draw the same Inbox.
    const reportTheme =
      !isOriginFromNovu &&
      isThemeWanted({ integration: inAppIntegration, subscriberId: subscriberEntity.subscriberId, now: Date.now() });

    // An empty FRONT_BASE_URL builds a regex that matches every origin, which would drop all customer sessions.
    const isDashboardSession = Boolean(process.env.FRONT_BASE_URL) && isOriginFromNovu;
    if (!isDashboardSession) {
      void this.subscriberSessionAuthStatsService.record({
        environmentId: environment._id,
        authMethod: auth.method,
        clientVersion: command.clientVersion,
        source: SubscriberSessionSourceEnum.INBOX,
      });
    }

    return {
      applicationIdentifier: environment.identifier,
      token,
      totalUnreadCount,
      unreadCount,
      removeNovuBranding,
      maxSnoozeDurationHours,
      isDevelopmentMode: this.isInboxDevelopmentMode(environment),
      schedule,
      contextKeys,
      ...(reportTheme ? { reportTheme } : {}),
    };
  }

  private async resolveHashIdentity(command: SessionCommand, report: SessionSignInReporter): Promise<SessionIdentity> {
    this.validateRequestData(command.requestData);

    const subscriber = this.buildPlatformSubscriber(command.requestData);
    const applicationIdentifier = await this.getApplicationIdentifier(command.requestData, command.clientIp);

    const environment = await this.environmentRepository.findEnvironmentByIdentifier(applicationIdentifier);
    if (!environment) {
      throw new BadRequestException('Please provide a valid application identifier');
    }
    report(environmentOf(environment));

    if (
      await this.subscriberTokensRequirement.isRequired({
        organizationId: environment._organizationId,
        environmentId: environment._id,
      })
    ) {
      throw subscriberTokenRequiredForInboxSession(this.isInboxDevelopmentMode(environment));
    }

    const inAppIntegration = await this.selectInAppIntegration(environment);

    const environmentApiKeys = await this.apiKeyRevocationService.getSigningKeys({
      organizationId: environment._organizationId,
      environmentId: environment._id,
      apiKeys: environment.apiKeys,
    });
    const hmacValid = isHmacValidForAnyKey(
      environmentApiKeys,
      subscriber.subscriberId,
      command.requestData.subscriberHash
    );

    await this.apiKeyRevocationService.recordOldKeySubscriberHash({
      organizationId: environment._organizationId,
      environmentId: environment._id,
      apiKeys: environment.apiKeys,
      signingKeys: environmentApiKeys,
      subscriberId: subscriber.subscriberId,
      subscriberHash: command.requestData.subscriberHash,
      source: SubscriberSessionSourceEnum.INBOX,
    });

    if (inAppIntegration.credentials.hmac) {
      validateHmacEncryption({
        apiKeys: environmentApiKeys,
        subscriberId: subscriber.subscriberId,
        subscriberHash: command.requestData.subscriberHash,
      });

      if (command.requestData.context) {
        validateContextHmacEncryption({
          apiKeys: environmentApiKeys,
          context: command.requestData.context,
          contextHash: command.requestData.contextHash,
        });
      }
    }

    return {
      environment,
      inAppIntegration,
      subscriber: { ...subscriber, data: subscriber.data as CustomDataType },
      context: command.requestData.context,
      auth: { method: hmacValid ? SubscriberSessionAuthMethodEnum.HMAC : SubscriberSessionAuthMethodEnum.NONE },
    };
  }

  private async resolveTokenIdentity(
    token: string,
    applicationIdentifier: string | undefined,
    report: SessionSignInReporter
  ): Promise<SessionIdentity> {
    const grant = parseSubscriberLoginGrant(this.novuTokens.verify('subscriberLogin', token));

    const environment = await this.environmentRepository.findOne({ _id: grant.environmentId });
    if (!environment) {
      throw subscriberTokenInvalidError();
    }
    report(environmentOf(environment));
    if (applicationIdentifier && applicationIdentifier !== environment.identifier) {
      throw subscriberTokenInvalidError(
        'The subscriber token was created for a different environment than the applicationIdentifier. Create the token with the secret key of the environment the applicationIdentifier belongs to.'
      );
    }

    await assertSubscriberTokensEnabled({
      featureFlagsService: this.featureFlagsService,
      environmentId: environment._id,
      organizationId: environment._organizationId,
    });

    if (grant.isExpired) {
      throw subscriberTokenExpiredError();
    }

    return {
      environment,
      inAppIntegration: await this.selectInAppIntegration(environment),
      subscriber: { ...grant.profile, subscriberId: grant.subscriberId },
      context: grant.context,
      auth: { method: SubscriberSessionAuthMethodEnum.TOKEN, expiresAt: grant.expiresAt, scope: grant.scope },
    };
  }

  private async selectInAppIntegration(environment: EnvironmentEntity): Promise<IntegrationEntity> {
    const selection = await this.selectIntegration.execute(
      SelectIntegrationCommand.create({
        environmentId: environment._id,
        organizationId: environment._organizationId,
        channelType: ChannelTypeEnum.IN_APP,
        providerId: InAppProviderIdEnum.Novu,
        filterData: {},
      })
    );

    if (!selection) {
      throw new NotFoundException('The active in-app integration could not be found');
    }

    return selection.integration;
  }

  private async createDefaultSchedule({
    environment,
    defaultSchedule,
    subscriber,
    contextKeys,
  }: {
    environment: EnvironmentEntity;
    defaultSchedule?: ScheduleDto;
    subscriber: SubscriberEntity;
    contextKeys: string[];
  }): Promise<Schedule | undefined> {
    const schedule = await this.getSubscriberSchedule.execute(
      GetSubscriberScheduleCommand.create({
        organizationId: environment._organizationId,
        environmentId: environment._id,
        _subscriberId: subscriber._id,
        contextKeys,
      })
    );

    if (schedule || !defaultSchedule) {
      return schedule;
    }

    const updatedGlobalPreference = await this.updatePreferencesUsecase.execute(
      UpdatePreferencesCommand.create({
        organizationId: environment._organizationId,
        environmentId: environment._id,
        subscriber,
        subscriberId: subscriber.subscriberId,
        contextKeys,
        level: PreferenceLevelEnum.GLOBAL,
        includeInactiveChannels: false,
        schedule: defaultSchedule,
      })
    );

    return updatedGlobalPreference.schedule;
  }

  /**
   * Live (production-type) environments must not show the Inbox "Development mode" footer,
   * regardless of display name. Legacy orgs may lack `type`; fall back to the old name check.
   */
  private isInboxDevelopmentMode(environment: EnvironmentEntity): boolean {
    if (environment.identifier?.startsWith(this.KEYLESS_ENVIRONMENT_PREFIX)) {
      return true;
    }

    if (environment.type === EnvironmentTypeEnum.PROD) {
      return false;
    }

    if (environment.type === EnvironmentTypeEnum.DEV) {
      return true;
    }

    return environment.name.toLowerCase() !== 'production';
  }

  private validateRequestData(requestData: SubscriberSessionRequestDto): void {
    if (!requestData.applicationIdentifier && this.extractSubscriberInfo(requestData, true)?.subscriberId) {
      throw new UnprocessableEntityException(
        'A valid application identifier is required when providing subscriber information'
      );
    }
  }

  private buildPlatformSubscriber(requestData: SubscriberSessionRequestDto): SubscriberDto {
    if (!requestData.applicationIdentifier || this.isKeylessApplication(requestData.applicationIdentifier)) {
      return { subscriberId: KEYLESS_SUBSCRIBER_ID };
    }

    return this.extractSubscriberInfo(requestData);
  }

  private isKeylessApplication(applicationIdentifier: string): boolean {
    return applicationIdentifier.startsWith(this.KEYLESS_ENVIRONMENT_PREFIX);
  }

  private extractSubscriberInfo(requestData: SubscriberSessionRequestDto): SubscriberDto;
  private extractSubscriberInfo(requestData: SubscriberSessionRequestDto, safe: true): SubscriberDto | null;
  private extractSubscriberInfo(requestData: SubscriberSessionRequestDto, safe: boolean = false): SubscriberDto | null {
    const subscriber: SubscriberDto | null = this.normalizeSubscriber(requestData.subscriber);

    if (subscriber?.subscriberId) {
      return subscriber;
    }

    // TODO: Backward compatibility support - remove in future versions (see NV-5801)
    if (requestData.subscriberId) {
      return { subscriberId: requestData.subscriberId };
    }

    if (safe) {
      return null;
    }

    throw new UnprocessableEntityException('Subscriber ID is required');
  }

  private normalizeSubscriber(subscriber: string | SubscriberDto | null | undefined): SubscriberDto | null {
    if (!subscriber) {
      return null;
    }

    if (typeof subscriber === 'string') {
      return { subscriberId: subscriber };
    }

    return subscriber;
  }

  private async getApplicationIdentifier(requestData: SubscriberSessionRequestDto, clientIp?: string): Promise<string> {
    const { applicationIdentifier } = requestData;
    const isKeylessInitialize = !applicationIdentifier;
    const isKeyless = applicationIdentifier?.includes(this.KEYLESS_ENVIRONMENT_PREFIX);
    const isKeylessExpired = isKeyless ? isKeylessEnvironmentExpired(applicationIdentifier) : false;

    if (isKeylessInitialize || isKeylessExpired) {
      await this.keylessAbuseGuard.assertEnvCreationAllowed(clientIp);
      const environment = await this.processKeyless();

      return environment.identifier;
    }

    if (!applicationIdentifier) {
      throw new BadRequestException('Application identifier is required');
    }

    return applicationIdentifier;
  }

  private async resolveContexts(
    environmentId: string,
    organizationId: string,
    context?: ContextPayload
  ): Promise<string[]> {
    if (!context) {
      return [];
    }

    const contexts = await this.contextRepository.findOrCreateContextsFromPayload(
      environmentId,
      organizationId,
      context
    );

    return contexts.map((context) => context.key);
  }

  private async getMaxSnoozeDurationHours(apiServiceLevel: ApiServiceLevelEnum) {
    if (process.env.NOVU_ENTERPRISE !== 'true') {
      return 0;
    }

    const tierLimitMs = getFeatureForTierAsNumber(
      FeatureNameEnum.PLATFORM_MAX_SNOOZE_DURATION,
      apiServiceLevel || ApiServiceLevelEnum.FREE,
      true
    );

    return tierLimitMs / 1000 / 60 / 60;
  }

  async processKeyless(): Promise<EnvironmentResponseDto> {
    if (process.env.NOVU_ENTERPRISE !== 'true') {
      throw new BadRequestException('Keyless is not supported in community edition');
    }

    const keylessOrganizationId = process.env.KEYLESS_ORGANIZATION_ID;
    if (!keylessOrganizationId) {
      throw new InternalServerErrorException('Keyless Organization ID is not configured');
    }

    const organization = await this.organizationRepository.findById(keylessOrganizationId);

    if (!organization) {
      this.logger.error('Keyless Organization not found');
      throw new InternalServerErrorException('Keyless Organization not found');
    }

    const isKeylessEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_KEYLESS_ENVIRONMENT_CREATION_ENABLED,
      defaultValue: false,
      organization,
    });

    if (!isKeylessEnabled) {
      throw new BadRequestException('Keyless environment creation is currently disabled.');
    }

    if (!areNovuManagedClaudeCredentialsSet()) {
      throw new BadRequestException(
        'Keyless Connect requires NOVU_MANAGED_CLAUDE_API_KEY to be configured on the API server.'
      );
    }

    const isDemoManagedClaudeEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_DEMO_MANAGED_CLAUDE_ENABLED,
      defaultValue: false,
      organization,
    });

    if (!isDemoManagedClaudeEnabled) {
      throw new BadRequestException(
        'Keyless Connect requires the IS_DEMO_MANAGED_CLAUDE_ENABLED feature flag to be enabled on the API server.'
      );
    }

    const keylessUserEmail = process.env.KEYLESS_USER_EMAIL;
    if (!keylessUserEmail) {
      throw new InternalServerErrorException('Keyless User email is not configured');
    }

    const user = await this.communityUserRepository.findByEmail(keylessUserEmail);

    if (!user) {
      throw new InternalServerErrorException('Keyless User not found');
    }

    const key = `sk_${await this.generateUniqueApiKey.execute()}`;
    const encryptedApiKey = encryptApiKey(key);
    const hashedApiKey = createHash('sha256').update(key).digest('hex');

    const encodedDate = generateTimestampHex();
    const identifier = `${this.KEYLESS_ENVIRONMENT_PREFIX}${encodedDate}_${shortId(4)}`;
    const environment = await this.environmentRepository.create({
      _organizationId: organization._id,
      name: `Keyless ${new Date().toISOString()}`,
      identifier,
      type: EnvironmentTypeEnum.DEV,
      apiKeys: [
        {
          key: encryptedApiKey,
          _userId: user._id,
          hash: hashedApiKey,
        },
      ],
    });

    await this.createNovuIntegrationsUsecase.execute(
      CreateNovuIntegrationsCommand.create({
        environmentId: environment._id,
        organizationId: environment._organizationId,
        userId: user._id,
        name: EnvironmentEnum.DEVELOPMENT,
        channels: [ChannelTypeEnum.IN_APP, ChannelTypeEnum.EMAIL],
        includeManagedClaude: true,
        environmentType: EnvironmentTypeEnum.DEV,
      })
    );

    await this.createWorkflowsUsecase(environment._id, environment._organizationId, user._id);

    const environmentDto = this.convertEnvironmentEntityToDto(environment);

    this.logger.info('Keyless environment created successfully');

    return environmentDto;
  }

  async createWorkflowsUsecase(environmentId: string, organizationId: string, userId: string) {
    const inAppTemplate = await this.messageTemplateRepository.create({
      type: StepTypeEnum.IN_APP,
      content: '',
      avatar: 'https://dashboard.novu.co/images/info.svg',
      _environmentId: environmentId,
      _organizationId: organizationId,
      _creatorId: userId,
      active: true,
      name: 'In-App Notification',
      controls: {
        schema: {
          type: 'object',
          properties: {
            subject: {
              type: 'string',
            },
            body: {
              type: 'string',
            },
            skip: {
              type: 'object',
            },
            disableOutputSanitization: {
              type: 'boolean',
            },
            avatar: {
              type: 'string',
              pattern:
                '^(?:\\{\\{[^}]*\\}\\}.*|(?!mailto:)(?:https?:\\/\\/[^\\s/$.?#][^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)|\\/[^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)$',
            },
            primaryAction: {
              type: 'object',
              properties: {
                label: {
                  type: 'string',
                },
                redirect: {
                  type: 'object',
                  properties: {
                    url: {
                      type: 'string',
                      pattern:
                        '^(?:\\{\\{[^}]*\\}\\}.*|(?!mailto:)(?:https?:\\/\\/[^\\s/$.?#][^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)|\\/[^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)$',
                    },
                    target: {
                      type: 'string',
                      enum: ['_self', '_blank', '_parent', '_top', '_unfencedTop'],
                    },
                  },
                  required: ['url', 'target'],
                  additionalProperties: false,
                },
              },
              required: ['label'],
              additionalProperties: false,
            },
            secondaryAction: {
              type: 'object',
              properties: {
                label: {
                  type: 'string',
                },
                redirect: {
                  type: 'object',
                  properties: {
                    url: {
                      type: 'string',
                      pattern:
                        '^(?:\\{\\{[^}]*\\}\\}.*|(?!mailto:)(?:https?:\\/\\/[^\\s/$.?#][^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)|\\/[^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)$',
                    },
                    target: {
                      type: 'string',
                      enum: ['_self', '_blank', '_parent', '_top', '_unfencedTop'],
                    },
                  },
                  required: ['url', 'target'],
                  additionalProperties: false,
                },
              },
              required: ['label'],
              additionalProperties: false,
            },
            data: {
              type: 'object',
            },
            redirect: {
              type: 'object',
              properties: {
                url: {
                  type: 'string',
                  pattern:
                    '^(?:\\{\\{[^}]*\\}\\}.*|(?!mailto:)(?:https?:\\/\\/[^\\s/$.?#][^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)|\\/[^\\s]*(?:\\{\\{[^}]*\\}\\})*[^\\s]*)$',
                },
                target: {
                  type: 'string',
                  enum: ['_self', '_blank', '_parent', '_top', '_unfencedTop'],
                },
              },
              required: ['url', 'target'],
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
        uiSchema: {
          group: 'IN_APP',
          properties: {
            body: {
              component: 'IN_APP_BODY',
              placeholder: '',
            },
            avatar: {
              component: 'IN_APP_AVATAR',
              placeholder: 'https://dashboard.novu.co/images/info.svg',
            },
            subject: {
              component: 'IN_APP_PRIMARY_SUBJECT',
              placeholder: '',
            },
            primaryAction: {
              component: 'IN_APP_BUTTON_DROPDOWN',
              placeholder: null,
            },
            secondaryAction: {
              component: 'IN_APP_BUTTON_DROPDOWN',
              placeholder: null,
            },
            redirect: {
              component: 'URL_TEXT_BOX',
              placeholder: {
                url: {
                  placeholder: '',
                },
                target: {
                  placeholder: '_self',
                },
              },
            },
            skip: {
              component: 'QUERY_EDITOR',
            },
            disableOutputSanitization: {
              component: 'IN_APP_DISABLE_SANITIZATION_SWITCH',
              placeholder: false,
            },
            data: {
              component: 'DATA',
              placeholder: null,
            },
          },
        },
      },
    });

    const workflow = await this.notificationTemplateRepository.create({
      _environmentId: environmentId,
      _organizationId: organizationId,
      _creatorId: userId,
      name: 'Hello World!',
      description: 'A hello world workflow',
      active: true,
      draft: false,
      critical: false,
      tags: [],
      type: ResourceTypeEnum.BRIDGE,
      origin: ResourceOriginEnum.NOVU_CLOUD,
      steps: [
        {
          name: 'In-App Notification',
          template: inAppTemplate,
          active: true,
          stepId: 'in-app-step',
          filters: [],
          _templateId: inAppTemplate._id,
          _id: inAppTemplate._id,
        },
      ],
      triggers: [
        {
          type: 'event',
          identifier: KEYLESS_WORKFLOW_IDENTIFIER,
          variables: [
            { name: 'subject', type: 'string' },
            { name: 'body', type: 'string' },
          ],
        },
      ],
    });

    await this.preferencesRepository.create({
      _templateId: workflow._id,
      _environmentId: environmentId,
      _organizationId: organizationId,
      _userId: userId,
      type: PreferencesTypeEnum.USER_WORKFLOW,
      preferences: {
        all: {
          enabled: true,
          readOnly: false,
        },
        channels: {
          [ChannelTypeEnum.IN_APP]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.EMAIL]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.SMS]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.PUSH]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.CHAT]: {
            enabled: true,
            readOnly: false,
          },
        },
      },
    });

    await this.preferencesRepository.create({
      _templateId: workflow._id,
      _environmentId: environmentId,
      _organizationId: organizationId,
      _userId: userId,
      type: PreferencesTypeEnum.WORKFLOW_RESOURCE,
      preferences: {
        all: {
          enabled: true,
          readOnly: false,
        },
        channels: {
          [ChannelTypeEnum.IN_APP]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.EMAIL]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.SMS]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.PUSH]: {
            enabled: true,
            readOnly: false,
          },
          [ChannelTypeEnum.CHAT]: {
            enabled: true,
            readOnly: false,
          },
        },
      },
    });

    await this.upsertControlValuesUseCase.execute(
      UpsertControlValuesCommand.create({
        organizationId,
        environmentId,
        stepId: workflow.steps[0]._templateId,
        level: ControlValuesLevelEnum.STEP_CONTROLS,
        workflowId: workflow._id,
        newControlValues: {
          body: '{{payload.body}}',
          avatar: 'https://dashboard.novu.co/images/avatar.svg',
          subject: '{{payload.subject}}',
          primaryAction: {
            label: '{{payload.primaryActionText}}',
            redirect: {
              url: '{{payload.primaryActionUrl}}',
              target: '_blank',
            },
          },
          secondaryAction: {
            label: '{{payload.secondaryActionText}}',
            redirect: {
              url: '{{payload.secondaryActionUrl}}',
              target: '_blank',
            },
          },
          redirect: null,
          disableOutputSanitization: false,
          data: null,
        },
      })
    );

    return workflow;
  }

  private convertEnvironmentEntityToDto(environment: EnvironmentEntity) {
    const dto = new EnvironmentResponseDto();

    dto._id = environment._id;
    dto.name = environment.name;
    dto._organizationId = environment._organizationId;
    dto.identifier = environment.identifier;
    dto._parentId = environment._parentId;

    if (environment.apiKeys && environment.apiKeys.length > 0) {
      dto.apiKeys = environment.apiKeys.map((apiKey) => ({
        key: apiKey.key,
        hash: apiKey.hash,
        _userId: apiKey._userId,
      }));
    }

    return dto;
  }
}
