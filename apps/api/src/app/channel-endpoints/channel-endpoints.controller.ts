import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';

import { ApiBody, ApiExtraModels, ApiOperation, ApiParam, ApiTags, getSchemaPath } from '@nestjs/swagger';
import {
  assertNoHiddenValues,
  ExternalApiAccessible,
  NoCustomerData,
  ProductionRoleService,
  type RedactionRequest,
  RequirePermissions,
  restoreHiddenValuesFrom,
  SensitiveResource,
} from '@novu/application-generic';
import {
  ApiRateLimitCategoryEnum,
  ChannelEndpointByType,
  ChannelEndpointType,
  ENDPOINT_TYPES,
  PermissionsEnum,
  UserSessionData,
} from '@novu/shared';

import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ThrottlerCategory } from '../rate-limiting/guards/throttler.decorator';
import { ApiCommonResponses, ApiResponse } from '../shared/framework/response.decorator';
import { KeylessAccessible } from '../shared/framework/swagger/keyless.security';
import { SdkGroupName, SdkMethodName } from '../shared/framework/swagger/sdk.decorators';
import { UserSession } from '../shared/framework/user.decorator';
import { CredentialsViewService } from '../shared/services/credentials-view.service';
import { CreateChannelEndpointRequest } from './dtos/create-channel-endpoint-request.dto';
import {
  CreateGrafanaOnCallIntegrationEndpointDto,
  CreateLineUserEndpointDto,
  CreateMsTeamsChannelEndpointDto,
  CreateMsTeamsUserEndpointDto,
  CreateOpsgenieIntegrationEndpointDto,
  CreatePagerDutyServiceEndpointDto,
  CreatePhoneEndpointDto,
  CreateSlackChannelEndpointDto,
  CreateSlackUserEndpointDto,
  CreateTelegramChatEndpointDto,
  CreateToolWebhookEndpointDto,
  CreateWebexPersonEndpointDto,
  CreateWebexRoomEndpointDto,
  CreateWebhookEndpointDto,
} from './dtos/create-channel-endpoint-variants.dto';
import { mapChannelEndpointEntityToDto } from './dtos/dto.mapper';
import {
  GrafanaOnCallIntegrationEndpointDto,
  LineUserEndpointDto,
  MsTeamsChannelEndpointDto,
  MsTeamsUserEndpointDto,
  OpsgenieIntegrationEndpointDto,
  PagerDutyServiceEndpointDto,
  PhoneEndpointDto,
  SlackChannelEndpointDto,
  SlackUserEndpointDto,
  TelegramChatEndpointDto,
  ToolWebhookEndpointDto,
  WebexPersonEndpointDto,
  WebexRoomEndpointDto,
  WebhookEndpointDto,
} from './dtos/endpoint-types.dto';
import { GetChannelEndpointResponseDto } from './dtos/get-channel-endpoint-response.dto';
import { GetChannelEndpointResponseDtoRedactor } from './dtos/get-channel-endpoint-response.dto.redactor';
import { ListChannelEndpointsQueryDto } from './dtos/list-channel-endpoints-query.dto';
import { ListChannelEndpointsResponseDto } from './dtos/list-channel-endpoints-response.dto';
import { ListChannelEndpointsResponseDtoRedactor } from './dtos/list-channel-endpoints-response.dto.redactor';
import { UpdateChannelEndpointRequestDto } from './dtos/update-channel-endpoint-request.dto';
import { CreateChannelEndpointCommand } from './usecases/create-channel-endpoint/create-channel-endpoint.command';
import { CreateChannelEndpoint } from './usecases/create-channel-endpoint/create-channel-endpoint.usecase';
import { DeleteChannelEndpointCommand } from './usecases/delete-channel-endpoint/delete-channel-endpoint.command';
import { DeleteChannelEndpoint } from './usecases/delete-channel-endpoint/delete-channel-endpoint.usecase';
import { GetChannelEndpointCommand } from './usecases/get-channel-endpoint/get-channel-endpoint.command';
import { GetChannelEndpoint } from './usecases/get-channel-endpoint/get-channel-endpoint.usecase';
import { ListChannelEndpointsCommand } from './usecases/list-channel-endpoints/list-channel-endpoints.command';
import { ListChannelEndpoints } from './usecases/list-channel-endpoints/list-channel-endpoints.usecase';
import { UpdateChannelEndpointCommand } from './usecases/update-channel-endpoint/update-channel-endpoint.command';
import { UpdateChannelEndpoint } from './usecases/update-channel-endpoint/update-channel-endpoint.usecase';

@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@Controller({ path: '/channel-endpoints', version: '1' })
@UseInterceptors(ClassSerializerInterceptor)
@ApiExtraModels(
  CreateSlackChannelEndpointDto,
  CreateSlackUserEndpointDto,
  CreateWebhookEndpointDto,
  CreatePhoneEndpointDto,
  CreateMsTeamsChannelEndpointDto,
  CreateMsTeamsUserEndpointDto,
  CreateTelegramChatEndpointDto,
  CreateWebexPersonEndpointDto,
  CreateWebexRoomEndpointDto,
  CreateLineUserEndpointDto,
  CreatePagerDutyServiceEndpointDto,
  CreateOpsgenieIntegrationEndpointDto,
  CreateGrafanaOnCallIntegrationEndpointDto,
  CreateToolWebhookEndpointDto,
  SlackChannelEndpointDto,
  SlackUserEndpointDto,
  WebhookEndpointDto,
  PhoneEndpointDto,
  MsTeamsChannelEndpointDto,
  MsTeamsUserEndpointDto,
  TelegramChatEndpointDto,
  WebexPersonEndpointDto,
  WebexRoomEndpointDto,
  LineUserEndpointDto,
  PagerDutyServiceEndpointDto,
  OpsgenieIntegrationEndpointDto,
  GrafanaOnCallIntegrationEndpointDto,
  ToolWebhookEndpointDto
)
@ExternalApiAccessible()
@RequireAuthentication()
@ApiTags('Channel Endpoints')
@SdkGroupName('ChannelEndpoints')
@ApiCommonResponses()
export class ChannelEndpointsController {
  constructor(
    private readonly listChannelEndpointsUsecase: ListChannelEndpoints,
    private readonly getChannelEndpointUsecase: GetChannelEndpoint,
    private readonly createChannelEndpointUsecase: CreateChannelEndpoint,
    private readonly updateChannelEndpointUsecase: UpdateChannelEndpoint,
    private readonly deleteChannelEndpointUsecase: DeleteChannelEndpoint,
    private readonly credentialsViewService: CredentialsViewService,
    private readonly productionRole: ProductionRoleService
  ) {}

  @Get()
  @SensitiveResource(ListChannelEndpointsResponseDtoRedactor)
  @ApiOperation({
    summary: 'List all channel endpoints',
    description: `List all channel endpoints for a resource based on query filters.`,
  })
  @ApiResponse(ListChannelEndpointsResponseDto, 200)
  @ExternalApiAccessible()
  // Keyless: the `human` CLI setup polls this list to detect the Telegram
  // /start link landing; the keyless strategy already scopes results to the
  // caller's own keyless environment.
  @KeylessAccessible()
  @SdkMethodName('list')
  @RequirePermissions(PermissionsEnum.INTEGRATION_READ)
  async listChannelEndpoints(
    @UserSession() user: UserSessionData,
    @Query() query: ListChannelEndpointsQueryDto
  ): Promise<ListChannelEndpointsResponseDto> {
    const result = await this.listChannelEndpointsUsecase.execute(
      ListChannelEndpointsCommand.create({
        user,
        limit: query.limit || 10,
        after: query.after,
        before: query.before,
        orderDirection: query.orderDirection,
        orderBy: query.orderBy || 'createdAt',
        includeCursor: query.includeCursor,
        subscriberId: query.subscriberId,
        contextKeys: query.contextKeys,
        channel: query.channel,
        providerId: query.providerId,
        integrationIdentifier: query.integrationIdentifier,
        connectionIdentifier: query.connectionIdentifier,
      })
    );

    const credentialsView = await this.credentialsViewService.getSubscriberCredentialsView(user);

    return {
      data: result.data.map((channelEndpoint) => mapChannelEndpointEntityToDto(channelEndpoint, credentialsView)),
      next: result.next,
      previous: result.previous,
      totalCount: result.totalCount ?? 0,
      totalCountCapped: result.totalCountCapped ?? false,
    };
  }

  @Get('/:identifier')
  @SensitiveResource(GetChannelEndpointResponseDtoRedactor)
  @ApiOperation({
    summary: 'Retrieve a channel endpoint',
    description: `Retrieve a specific channel endpoint by its unique identifier.`,
  })
  @ApiParam({ name: 'identifier', description: 'The unique identifier of the channel endpoint', type: String })
  @ApiResponse(GetChannelEndpointResponseDto, 200)
  @ExternalApiAccessible()
  @SdkMethodName('retrieve')
  @RequirePermissions(PermissionsEnum.INTEGRATION_READ)
  async getChannelEndpoint(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string
  ): Promise<GetChannelEndpointResponseDto> {
    const channelEndpoint = await this.getChannelEndpointUsecase.execute(
      GetChannelEndpointCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
      })
    );
    const credentialsView = await this.credentialsViewService.getSubscriberCredentialsView(user);

    return mapChannelEndpointEntityToDto(channelEndpoint, credentialsView);
  }

  @Post()
  @SensitiveResource(GetChannelEndpointResponseDtoRedactor)
  @ApiOperation({
    summary: 'Create a channel endpoint',
    description: `Create a new channel endpoint for a resource.`,
  })
  @ApiBody({
    description: 'Channel endpoint creation request. The structure varies based on the type field.',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(CreateSlackChannelEndpointDto) },
        { $ref: getSchemaPath(CreateSlackUserEndpointDto) },
        { $ref: getSchemaPath(CreateWebhookEndpointDto) },
        { $ref: getSchemaPath(CreatePhoneEndpointDto) },
        { $ref: getSchemaPath(CreateMsTeamsChannelEndpointDto) },
        { $ref: getSchemaPath(CreateMsTeamsUserEndpointDto) },
        { $ref: getSchemaPath(CreateTelegramChatEndpointDto) },
        { $ref: getSchemaPath(CreateWebexRoomEndpointDto) },
        { $ref: getSchemaPath(CreateWebexPersonEndpointDto) },
        { $ref: getSchemaPath(CreateLineUserEndpointDto) },
        { $ref: getSchemaPath(CreatePagerDutyServiceEndpointDto) },
        { $ref: getSchemaPath(CreateOpsgenieIntegrationEndpointDto) },
        { $ref: getSchemaPath(CreateGrafanaOnCallIntegrationEndpointDto) },
        { $ref: getSchemaPath(CreateToolWebhookEndpointDto) },
      ],
      discriminator: {
        propertyName: 'type',
        mapping: {
          [ENDPOINT_TYPES.SLACK_CHANNEL]: getSchemaPath(CreateSlackChannelEndpointDto),
          [ENDPOINT_TYPES.SLACK_USER]: getSchemaPath(CreateSlackUserEndpointDto),
          [ENDPOINT_TYPES.WEBHOOK]: getSchemaPath(CreateWebhookEndpointDto),
          [ENDPOINT_TYPES.PHONE]: getSchemaPath(CreatePhoneEndpointDto),
          [ENDPOINT_TYPES.MS_TEAMS_CHANNEL]: getSchemaPath(CreateMsTeamsChannelEndpointDto),
          [ENDPOINT_TYPES.MS_TEAMS_USER]: getSchemaPath(CreateMsTeamsUserEndpointDto),
          [ENDPOINT_TYPES.TELEGRAM_CHAT]: getSchemaPath(CreateTelegramChatEndpointDto),
          [ENDPOINT_TYPES.WEBEX_ROOM]: getSchemaPath(CreateWebexRoomEndpointDto),
          [ENDPOINT_TYPES.WEBEX_PERSON]: getSchemaPath(CreateWebexPersonEndpointDto),
          [ENDPOINT_TYPES.LINE_USER]: getSchemaPath(CreateLineUserEndpointDto),
          [ENDPOINT_TYPES.PAGERDUTY_SERVICE]: getSchemaPath(CreatePagerDutyServiceEndpointDto),
          [ENDPOINT_TYPES.OPSGENIE_INTEGRATION]: getSchemaPath(CreateOpsgenieIntegrationEndpointDto),
          [ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION]: getSchemaPath(CreateGrafanaOnCallIntegrationEndpointDto),
          [ENDPOINT_TYPES.TOOL_WEBHOOK]: getSchemaPath(CreateToolWebhookEndpointDto),
        },
      },
    },
  })
  @ApiResponse(GetChannelEndpointResponseDto, 201)
  @SdkMethodName('create')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.INTEGRATION_WRITE)
  async createChannelEndpoint(
    @UserSession() user: UserSessionData,
    @Body() body: CreateChannelEndpointRequest,
    @Req() request: RedactionRequest
  ): Promise<GetChannelEndpointResponseDto> {
    await this.assertCanSetToolWebhook(user, () => body.type);
    assertNoHiddenValues(request, body);

    const channelEndpoint = await this.createChannelEndpointUsecase.execute(
      CreateChannelEndpointCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier: body.identifier,
        integrationIdentifier: body.integrationIdentifier,
        connectionIdentifier: body.connectionIdentifier,
        subscriberId: body.subscriberId,
        createSubscriberIfMissing: body.createSubscriberIfMissing,
        context: body.context,
        type: body.type,
        endpoint: body.endpoint as ChannelEndpointByType[typeof body.type],
      })
    );
    const credentialsView = await this.credentialsViewService.getSubscriberCredentialsView(user);

    return mapChannelEndpointEntityToDto(channelEndpoint, credentialsView);
  }

  @Patch('/:identifier')
  @SensitiveResource(GetChannelEndpointResponseDtoRedactor)
  @ApiOperation({
    summary: 'Update a channel endpoint',
    description: `Update an existing channel endpoint by its unique identifier.`,
  })
  @ApiParam({ name: 'identifier', description: 'The unique identifier of the channel endpoint', type: String })
  @ApiResponse(GetChannelEndpointResponseDto, 200)
  @SdkMethodName('update')
  @RequirePermissions(PermissionsEnum.INTEGRATION_WRITE)
  @ExternalApiAccessible()
  async updateChannelEndpoint(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Body() body: UpdateChannelEndpointRequestDto,
    @Req() request: RedactionRequest
  ): Promise<GetChannelEndpointResponseDto> {
    const getStored = () =>
      this.getChannelEndpointUsecase.execute(
        GetChannelEndpointCommand.create({
          environmentId: user.environmentId,
          organizationId: user.organizationId,
          identifier,
        })
      );
    await this.assertCanSetToolWebhook(user, async () => (await getStored()).type);

    // The endpoint was shown masked whole, so it's kept whole or replaced whole.
    const { endpoint } = await restoreHiddenValuesFrom(request, body, {
      wholeBlocks: ['endpoint'],
      loadStored: async () => ({ endpoint: (await getStored()).endpoint }),
    });
    const channelEndpoint = await this.updateChannelEndpointUsecase.execute(
      UpdateChannelEndpointCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
        endpoint: endpoint as ChannelEndpointByType[ChannelEndpointType],
      })
    );
    const credentialsView = await this.credentialsViewService.getSubscriberCredentialsView(user);

    return mapChannelEndpointEntityToDto(channelEndpoint, credentialsView);
  }

  @Delete('/:identifier')
  @NoCustomerData('no body')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete a channel endpoint',
    description: `Delete a specific channel endpoint by its unique identifier.`,
  })
  @ApiParam({ name: 'identifier', description: 'The unique identifier of the channel endpoint', type: String })
  @SdkMethodName('delete')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.INTEGRATION_WRITE)
  async deleteChannelEndpoint(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string
  ): Promise<void> {
    await this.deleteChannelEndpointUsecase.execute(
      DeleteChannelEndpointCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
      })
    );
  }

  /**
   * A tool webhook also receives the headers saved on its integration, which only Owners and Admins see in Production.
   * So there only they, and API keys, choose where one sends.
   */
  private async assertCanSetToolWebhook(
    user: UserSessionData,
    getType: () => ChannelEndpointType | Promise<ChannelEndpointType>
  ): Promise<void> {
    if ((await this.productionRole.isRestricted(user)) && (await getType()) === ENDPOINT_TYPES.TOOL_WEBHOOK) {
      throw new ForbiddenException('Only Owners and Admins can add or change tool webhooks in Production.');
    }
  }
}
