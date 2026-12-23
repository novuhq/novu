import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import {
  FeatureFlagsService,
  NoCustomerData,
  ProductFeature,
  RequirePermissions,
  SkipPermissionsCheck,
} from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  ApiServiceLevelEnum,
  buildDashboardSubscriberId,
  FeatureFlagsKeysEnum,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
  PermissionsEnum,
  ProductFeatureKeyEnum,
  UserSessionData,
} from '@novu/shared';
import { ErrorDto } from '../../error-dto';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible, OAuthAccessible } from '../auth/framework/external-api.decorator';
import { ApiKey } from '../shared/dtos/api-key';
import { ApiCommonResponses, ApiResponse } from '../shared/framework/response.decorator';
import { SdkGroupName, SdkMethodName } from '../shared/framework/swagger/sdk.decorators';
import { UserSession } from '../shared/framework/user.decorator';
import { assertSubscriberTokensEnabled } from '../shared/utils/assert-subscriber-tokens-enabled';
import {
  assertEnvironmentScopedAccess,
  isEnvironmentScopedAuthScheme,
  isInternalAuthScheme,
} from '../shared/utils/auth.utils';
import { CreateSubscriberTokenResponseDto } from '../subscribers-v2/dtos/create-subscriber-token-response.dto';
import { CreateSubscriberTokenCommand } from '../subscribers-v2/usecases/create-subscriber-token/create-subscriber-token.command';
import { CreateSubscriberToken } from '../subscribers-v2/usecases/create-subscriber-token/create-subscriber-token.usecase';
import { CreateDashboardInboxTokenRequestDto } from './dtos/create-dashboard-inbox-token-request.dto';
import { CreateEnvironmentRequestDto } from './dtos/create-environment-request.dto';
import { DashboardInboxHashesResponseDto } from './dtos/dashboard-inbox-hashes-response.dto';
import { EnvironmentResponseDto } from './dtos/environment-response.dto';
import { SubscriberSessionStatsQueryDto, SubscriberSessionStatsResponseDto } from './dtos/subscriber-session-stats.dto';
import {
  SubscriberTokensSettingResponseDto,
  UpdateSubscriberTokensSettingRequestDto,
} from './dtos/subscriber-tokens-setting.dto';
import { UpdateEnvironmentRequestDto } from './dtos/update-environment-request.dto';
import { BuildDashboardInboxHashesCommand } from './usecases/build-dashboard-inbox-hashes/build-dashboard-inbox-hashes.command';
import { BuildDashboardInboxHashes } from './usecases/build-dashboard-inbox-hashes/build-dashboard-inbox-hashes.usecase';
import { CreateApiKey } from './usecases/create-api-key/create-api-key.usecase';
import { CreateEnvironmentCommand } from './usecases/create-environment/create-environment.command';
import { CreateEnvironment } from './usecases/create-environment/create-environment.usecase';
import { DeleteApiKeyCommand } from './usecases/delete-api-key/delete-api-key.command';
import { DeleteApiKey } from './usecases/delete-api-key/delete-api-key.usecase';
import { DeleteEnvironmentCommand } from './usecases/delete-environment/delete-environment.command';
import { DeleteEnvironment } from './usecases/delete-environment/delete-environment.usecase';
import { GetApiKeysCommand } from './usecases/get-api-keys/get-api-keys.command';
import { GetApiKeys } from './usecases/get-api-keys/get-api-keys.usecase';
import { GetEnvironment, GetEnvironmentCommand } from './usecases/get-environment';
import { GetMyEnvironmentsCommand } from './usecases/get-my-environments/get-my-environments.command';
import { GetMyEnvironments } from './usecases/get-my-environments/get-my-environments.usecase';
import { GetSubscriberSessionStatsCommand } from './usecases/get-subscriber-session-stats/get-subscriber-session-stats.command';
import { GetSubscriberSessionStats } from './usecases/get-subscriber-session-stats/get-subscriber-session-stats.usecase';
import { RegenerateApiKeys } from './usecases/regenerate-api-keys/regenerate-api-keys.usecase';
import { UpdateEnvironmentCommand } from './usecases/update-environment/update-environment.command';
import { UpdateEnvironment } from './usecases/update-environment/update-environment.usecase';
import { UpdateSubscriberTokensSettingCommand } from './usecases/update-subscriber-tokens-setting/update-subscriber-tokens-setting.command';
import { UpdateSubscriberTokensSetting } from './usecases/update-subscriber-tokens-setting/update-subscriber-tokens-setting.usecase';

/**
 * @deprecated use EnvironmentsControllerV2
 */
@ApiCommonResponses()
@Controller('/environments')
@UseInterceptors(ClassSerializerInterceptor)
@RequireAuthentication()
@ApiTags('Environments')
export class EnvironmentsControllerV1 {
  constructor(
    private createEnvironmentUsecase: CreateEnvironment,
    private updateEnvironmentUsecase: UpdateEnvironment,
    private getApiKeysUsecase: GetApiKeys,
    private createApiKeyUsecase: CreateApiKey,
    private deleteApiKeyUsecase: DeleteApiKey,
    private regenerateApiKeysUsecase: RegenerateApiKeys,
    private getEnvironmentUsecase: GetEnvironment,
    private getMyEnvironmentsUsecase: GetMyEnvironments,
    private deleteEnvironmentUsecase: DeleteEnvironment,
    private buildDashboardInboxHashesUsecase: BuildDashboardInboxHashes,
    private updateSubscriberTokensSettingUsecase: UpdateSubscriberTokensSetting,
    private getSubscriberSessionStatsUsecase: GetSubscriberSessionStats,
    private createSubscriberTokenUsecase: CreateSubscriberToken,
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagService: FeatureFlagsService
  ) {}

  @Get('/me')
  @NoCustomerData('the current environment’s settings')
  @ApiOperation({
    summary: 'Get current environment',
  })
  @ApiResponse(EnvironmentResponseDto)
  @ExternalApiAccessible()
  @ApiExcludeEndpoint()
  @SkipPermissionsCheck()
  async getCurrentEnvironment(@UserSession() user: UserSessionData): Promise<EnvironmentResponseDto> {
    return await this.getEnvironmentUsecase.execute(
      GetEnvironmentCommand.create({
        environmentId: user.environmentId,
        userId: user._id,
        organizationId: user.organizationId,
      })
    );
  }

  @Get('/me/dashboard-inbox-hashes')
  @NoCustomerData('hmac hashes of the team member’s dashboard subscriber ids')
  @ApiOperation({
    summary: 'Sign the dashboard Inbox and web chat identities of the current environment',
    description:
      'Returns HMAC hashes, signed with the current environment API key, for the subscriber ids the dashboard ' +
      'opens sessions as (the authenticated user and their web chat tester).',
  })
  @ApiResponse(DashboardInboxHashesResponseDto)
  @ApiExcludeEndpoint()
  @SkipPermissionsCheck()
  async getDashboardInboxHashes(@UserSession() user: UserSessionData): Promise<DashboardInboxHashesResponseDto> {
    return await this.buildDashboardInboxHashesUsecase.execute(
      BuildDashboardInboxHashesCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
      })
    );
  }

  @Get('/me/subscriber-session-stats')
  @NoCustomerData('subscriber session counts by sdk client')
  @ApiOperation({ summary: 'Count subscriber sessions of the current environment by auth method and SDK client' })
  @ApiResponse(SubscriberSessionStatsResponseDto)
  @ApiExcludeEndpoint()
  @RequirePermissions(PermissionsEnum.API_KEY_READ)
  async getSubscriberSessionStats(
    @UserSession() user: UserSessionData,
    @Query() query: SubscriberSessionStatsQueryDto
  ): Promise<SubscriberSessionStatsResponseDto> {
    return await this.getSubscriberSessionStatsUsecase.execute(
      GetSubscriberSessionStatsCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        days: query.days,
      })
    );
  }

  @Post('/me/dashboard-inbox-token')
  @NoCustomerData('a subscriber token for the signed-in team member')
  @ApiOperation({
    summary: 'Create a subscriber token for the dashboard Inbox of the current environment',
    description:
      'Signs a subscriber login token for the authenticated user, or their Web Chat tester, in the current ' +
      'environment, so the dashboard Inbox, Web Chat tester and Novu Connect sign in without the environment ' +
      'API key. Only subscribers derived from the session user can be signed.',
  })
  @ApiResponse(CreateSubscriberTokenResponseDto, 201)
  @ApiExcludeEndpoint()
  @SkipPermissionsCheck()
  async createDashboardInboxToken(
    @UserSession() user: UserSessionData,
    @Body() body: CreateDashboardInboxTokenRequestDto
  ): Promise<CreateSubscriberTokenResponseDto> {
    return await this.createSubscriberTokenUsecase.execute(
      CreateSubscriberTokenCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        subscriberId: buildDashboardSubscriberId({ userId: user._id, identity: body.identity ?? 'user' }),
        request: {
          subscriber: {
            firstName: user.firstName || undefined,
            lastName: user.lastName || undefined,
            email: user.email || undefined,
            avatar: user.profilePicture || undefined,
            timezone: body.timezone,
          },
        },
      })
    );
  }

  @Post('/')
  @NoCustomerData('the new environment’s settings')
  @ApiOperation({
    summary: 'Create an environment',
    description: `Creates a new environment within the current organization. 
    Environments allow you to manage different stages of your application development lifecycle.
    Each environment has its own set of API keys and configurations.`,
  })
  @ApiResponse(EnvironmentResponseDto, 201)
  @ApiResponse(ErrorDto, 402, false, false)
  @ProductFeature(ProductFeatureKeyEnum.MANAGE_ENVIRONMENTS)
  @SdkGroupName('Environments')
  @SdkMethodName('create')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.ENVIRONMENT_WRITE)
  async createEnvironment(
    @UserSession() user: UserSessionData,
    @Body() body: CreateEnvironmentRequestDto
  ): Promise<EnvironmentResponseDto> {
    // Neither an API key nor an internal (service) token may mint readable API keys.
    const isNonUserAuth = user.scheme === ApiAuthSchemeEnum.API_KEY || isInternalAuthScheme(user.scheme);
    const canAccessApiKeys = isNonUserAuth ? false : await this.canUserAccessApiKeys(user);

    return await this.createEnvironmentUsecase.execute(
      CreateEnvironmentCommand.create({
        name: body.name,
        userId: user._id,
        organizationId: user.organizationId,
        color: body.color,
        system: false,
        returnApiKeys: canAccessApiKeys,
      })
    );
  }

  @Get('/')
  @NoCustomerData('environment settings')
  @OAuthAccessible()
  @ApiOperation({
    summary: 'List all environments',
    description: `This API returns a list of environments for the current organization. 
    Each environment contains its configuration, API keys (if user has access), and metadata.`,
  })
  @ApiResponse(EnvironmentResponseDto, 200, true)
  @SdkGroupName('Environments')
  @SdkMethodName('list')
  @ExternalApiAccessible()
  @SkipPermissionsCheck()
  async listMyEnvironments(@UserSession() user: UserSessionData): Promise<EnvironmentResponseDto[]> {
    const isApiKeyAuth = user.scheme === ApiAuthSchemeEnum.API_KEY;
    // OAuth and internal (service) tokens act for a user but must not read API keys.
    const isDelegatedAuth = user.scheme === ApiAuthSchemeEnum.OAUTH2 || isInternalAuthScheme(user.scheme);
    let canAccessApiKeys = false;

    if (isApiKeyAuth) {
      canAccessApiKeys = true;
    } else if (!isDelegatedAuth) {
      canAccessApiKeys = await this.canUserAccessApiKeys(user);
    }

    const isListEnvironmentsApiKeysEnabled = await this.featureFlagService.getFlag({
      organization: { _id: user.organizationId },
      user: { _id: user._id },
      key: FeatureFlagsKeysEnum.IS_LIST_ENVIRONMENTS_API_KEYS_ENABLED,
      defaultValue: false,
    });

    const shouldScopeApiKeysToCallerEnvironment = isApiKeyAuth && !isListEnvironmentsApiKeysEnabled;

    return await this.getMyEnvironmentsUsecase.execute(
      GetMyEnvironmentsCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        returnApiKeys: canAccessApiKeys,
        apiKeysEnvironmentId: shouldScopeApiKeysToCallerEnvironment ? user.environmentId : undefined,
        userId: user._id,
      })
    );
  }

  @Put('/:environmentId')
  @NoCustomerData('the update result counts')
  @ApiOperation({
    summary: 'Update an environment',
    description: `Update an environment by its unique identifier **environmentId**. 
    You can modify the environment name, identifier, color, and other configuration settings.`,
  })
  @ApiParam({ name: 'environmentId', description: 'The unique identifier of the environment', type: String })
  @ApiResponse(EnvironmentResponseDto)
  @SdkGroupName('Environments')
  @SdkMethodName('update')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.ENVIRONMENT_WRITE)
  async updateMyEnvironment(
    @UserSession() user: UserSessionData,
    @Param('environmentId') environmentId: string,
    @Body() payload: UpdateEnvironmentRequestDto
  ) {
    assertEnvironmentScopedAccess(user.scheme, user.environmentId, environmentId);

    return await this.updateEnvironmentUsecase.execute(
      UpdateEnvironmentCommand.create({
        environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        name: payload.name,
        identifier: payload.identifier,
        _parentId: payload.parentId,
        color: payload.color,
        dns: payload.dns,
        bridge: payload.bridge,
      })
    );
  }

  @Put('/:environmentId/subscriber-tokens')
  @NoCustomerData('the environment’s subscriber token setting')
  @ApiOperation({ summary: 'Require signed subscriber tokens for an environment' })
  @ApiParam({ name: 'environmentId', description: 'The unique identifier of the environment', type: String })
  @ApiResponse(SubscriberTokensSettingResponseDto)
  @ApiExcludeEndpoint()
  @RequirePermissions(PermissionsEnum.ENVIRONMENT_WRITE)
  async updateSubscriberTokensSetting(
    @UserSession() user: UserSessionData,
    @Param('environmentId') environmentId: string,
    @Body() body: UpdateSubscriberTokensSettingRequestDto
  ): Promise<SubscriberTokensSettingResponseDto> {
    assertEnvironmentScopedAccess(user.scheme, user.environmentId, environmentId);
    // Turning off skips the flag check, so an environment can be cleared while the flag is off. A locked environment
    // stays locked either way: the lock outlives the flag on purpose.
    if (body.required) {
      await assertSubscriberTokensEnabled({
        featureFlagsService: this.featureFlagService,
        environmentId,
        organizationId: user.organizationId,
      });
    }

    return await this.updateSubscriberTokensSettingUsecase.execute(
      UpdateSubscriberTokensSettingCommand.create({
        environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        impersonatorId: user.impersonatorId,
        canOverrideLock: Boolean(user.impersonatorId),
        required: body.required,
      })
    );
  }

  @Get('/api-keys')
  @NoCustomerData('the environment’s api keys')
  @ApiOperation({
    summary: 'Get api keys',
  })
  @ApiResponse(ApiKey, 200, true)
  @ExternalApiAccessible()
  @SdkGroupName('Environments.ApiKeys')
  @ApiExcludeEndpoint()
  @RequirePermissions(PermissionsEnum.API_KEY_READ)
  async listOrganizationApiKeys(@UserSession() user: UserSessionData): Promise<ApiKey[]> {
    this.assertNotInternalAuth(user);

    const command = GetApiKeysCommand.create({
      userId: user._id,
      organizationId: user.organizationId,
      environmentId: user.environmentId,
    });

    return await this.getApiKeysUsecase.execute(command);
  }

  @Post('/api-keys')
  @NoCustomerData('the environment’s api keys')
  @ApiOperation({
    summary: 'Create an additional api key',
    description:
      'Creates an additional API key for the current environment to support rolling key rotation without downtime.',
  })
  @ApiResponse(ApiKey, 201, true)
  @ApiExcludeEndpoint()
  @RequirePermissions(PermissionsEnum.API_KEY_WRITE)
  async createOrganizationApiKey(@UserSession() user: UserSessionData): Promise<ApiKey[]> {
    this.assertNotInternalAuth(user);

    const command = GetApiKeysCommand.create({
      userId: user._id,
      organizationId: user.organizationId,
      environmentId: user.environmentId,
    });

    return await this.createApiKeyUsecase.execute(command);
  }

  @Delete('/api-keys/:hash')
  @NoCustomerData('no body')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete an api key',
    description: 'Deletes a specific API key of the current environment, identified by its SHA-256 hash.',
  })
  @ApiParam({ name: 'hash', description: 'The SHA-256 hash of the API key to delete', type: String })
  @ApiExcludeEndpoint()
  @RequirePermissions(PermissionsEnum.API_KEY_WRITE)
  async deleteOrganizationApiKey(@UserSession() user: UserSessionData, @Param('hash') hash: string): Promise<void> {
    this.assertNotInternalAuth(user);

    const command = DeleteApiKeyCommand.create({
      userId: user._id,
      organizationId: user.organizationId,
      environmentId: user.environmentId,
      hash,
    });

    await this.deleteApiKeyUsecase.execute(command);
  }

  @Post('/api-keys/regenerate')
  @NoCustomerData('the environment’s api keys')
  @ApiResponse(ApiKey, 201, true)
  @ApiExcludeEndpoint()
  @RequirePermissions(PermissionsEnum.API_KEY_WRITE)
  async regenerateOrganizationApiKeys(@UserSession() user: UserSessionData): Promise<ApiKey[]> {
    this.assertNotInternalAuth(user);

    const command = GetApiKeysCommand.create({
      userId: user._id,
      organizationId: user.organizationId,
      environmentId: user.environmentId,
    });

    return await this.regenerateApiKeysUsecase.execute(command);
  }

  @Delete('/:environmentId')
  @NoCustomerData('no body')
  @ApiOperation({
    summary: 'Delete an environment',
    description: `Delete an environment by its unique identifier **environmentId**. 
    This action is irreversible and will remove the environment and all its associated data.`,
  })
  @ApiParam({ name: 'environmentId', description: 'The unique identifier of the environment', type: String })
  @ProductFeature(ProductFeatureKeyEnum.MANAGE_ENVIRONMENTS)
  @SdkGroupName('Environments')
  @SdkMethodName('delete')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.ENVIRONMENT_WRITE)
  async deleteEnvironment(@UserSession() user: UserSessionData, @Param('environmentId') environmentId: string) {
    return await this.deleteEnvironmentUsecase.execute(
      DeleteEnvironmentCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId,
        userEnvironmentId: user.environmentId || undefined,
        restrictToUserEnvironment: isEnvironmentScopedAuthScheme(user.scheme),
      })
    );
  }

  private assertNotInternalAuth(user: UserSessionData): void {
    if (isInternalAuthScheme(user.scheme)) {
      throw new ForbiddenException('Internal tokens cannot manage API keys');
    }
  }

  private async canUserAccessApiKeys(user: UserSessionData): Promise<boolean> {
    const organization = await this.organizationRepository.findOne({
      _id: user.organizationId,
    });

    const [isRbacFlagEnabled, isRbacFeatureEnabled] = await Promise.all([
      this.featureFlagService.getFlag({
        organization: { _id: user.organizationId },
        user: { _id: user._id },
        key: FeatureFlagsKeysEnum.IS_RBAC_ENABLED,
        defaultValue: false,
      }),
      getFeatureForTierAsBoolean(
        FeatureNameEnum.ACCOUNT_ROLE_BASED_ACCESS_CONTROL_BOOLEAN,
        organization?.apiServiceLevel || ApiServiceLevelEnum.FREE
      ),
    ]);

    const isRbacEnabled = isRbacFlagEnabled && isRbacFeatureEnabled;

    if (!isRbacEnabled) {
      return true;
    }

    return user.permissions.includes(PermissionsEnum.API_KEY_READ);
  }
}
