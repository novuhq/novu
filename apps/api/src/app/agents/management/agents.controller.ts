import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  BridgeUrlRoleGuard,
  NoCustomerData,
  RequireApiKeyOutsideDevelopment,
  RequirePermissions,
} from '@novu/application-generic';
import {
  ApiRateLimitCategoryEnum,
  DirectionEnum,
  isAgentAnalyticsSource,
  NOVU_ANALYTICS_SOURCE_HEADER,
  PermissionsEnum,
  UserSessionData,
} from '@novu/shared';
import { RequireAuthentication } from '../../auth/framework/auth.decorator';
import { ExternalApiAccessible, OAuthAccessible } from '../../auth/framework/external-api.decorator';
import { ThrottlerCategory } from '../../rate-limiting/guards';
import {
  ApiCommonResponses,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiResponse,
} from '../../shared/framework/response.decorator';
import { KeylessAccessible } from '../../shared/framework/swagger/keyless.security';
import { SdkGroupName, SdkMethodName } from '../../shared/framework/swagger/sdk.decorators';
import { UserSession } from '../../shared/framework/user.decorator';
import { ConversationActivationService } from '../conversation-runtime/conversation/conversation-activation.service';
import { AgentRuntimeExceptionFilter } from '../shared/agent-runtime-exception.filter';
import {
  AgentResponseDto,
  ConversationUsageResponseDto,
  CreateAgentRequestDto,
  GetAgentUsageResponseDto,
  ListAgentsQueryDto,
  ListAgentsResponseDto,
  UpdateAgentBridgeRequestDto,
  UpdateAgentRequestDto,
} from '../shared/dtos';
import { type AgentEmojiEntry, ListAgentEmoji } from '../shared/emoji/list-agent-emoji/list-agent-emoji.usecase';
import { CreateAgentCommand } from './usecases/create-agent/create-agent.command';
import { CreateAgent } from './usecases/create-agent/create-agent.usecase';
import { DeleteAgentCommand } from './usecases/delete-agent/delete-agent.command';
import { DeleteAgent } from './usecases/delete-agent/delete-agent.usecase';
import { GetAgentCommand } from './usecases/get-agent/get-agent.command';
import { GetAgent } from './usecases/get-agent/get-agent.usecase';
import { GetAgentUsageCommand } from './usecases/get-agent-usage/get-agent-usage.command';
import { GetAgentUsage } from './usecases/get-agent-usage/get-agent-usage.usecase';
import { GetAgentWebChatHashCommand } from './usecases/get-agent-web-chat-hash/get-agent-web-chat-hash.command';
import {
  type AgentWebChatHashResponseDto,
  GetAgentWebChatHash,
} from './usecases/get-agent-web-chat-hash/get-agent-web-chat-hash.usecase';
import { ListAgentsCommand } from './usecases/list-agents/list-agents.command';
import { ListAgents } from './usecases/list-agents/list-agents.usecase';
import { UpdateAgentCommand } from './usecases/update-agent/update-agent.command';
import { UpdateAgent } from './usecases/update-agent/update-agent.usecase';

@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@ApiCommonResponses()
@Controller('/agents')
@UseInterceptors(ClassSerializerInterceptor)
@ApiTags('Agents')
@SdkGroupName('Agents')
@RequireAuthentication()
export class AgentsController {
  constructor(
    private readonly createAgentUsecase: CreateAgent,
    private readonly listAgentsUsecase: ListAgents,
    private readonly getAgentUsecase: GetAgent,
    private readonly getAgentUsageUsecase: GetAgentUsage,
    private readonly getAgentWebChatHashUsecase: GetAgentWebChatHash,
    private readonly updateAgentUsecase: UpdateAgent,
    private readonly deleteAgentUsecase: DeleteAgent,
    private readonly listAgentEmojiUsecase: ListAgentEmoji,
    private readonly conversationActivation: ConversationActivationService
  ) {}

  @Get('/usage/conversations')
  @NoCustomerData('active conversation counts for the billing period')
  @ApiExcludeEndpoint()
  @ApiResponse(ConversationUsageResponseDto)
  @ApiOperation({
    summary: 'Get active-conversations usage',
    description:
      'Returns the number of active conversations counted for the organization in the current billing period, ' +
      'the amount included in the plan (`null` when unlimited), and the period bounds.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  async getConversationUsage(@UserSession() user: UserSessionData): Promise<ConversationUsageResponseDto> {
    const usage = await this.conversationActivation.getUsage(user.organizationId);

    return {
      current: usage.current,
      included: usage.included,
      periodStart: usage.periodStart.toISOString(),
      periodEnd: usage.periodEnd.toISOString(),
    };
  }

  @Get('/emoji')
  @NoCustomerData('the emoji agents can react with')
  @ApiExcludeEndpoint()
  @ApiOperation({
    summary: 'List available emoji',
    description:
      'Returns the set of well-known cross-platform emoji names supported for agent reactions. ' +
      'Each entry includes the normalized name and a unicode representation for display.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  listAgentEmoji(): Promise<AgentEmojiEntry[]> {
    return this.listAgentEmojiUsecase.execute();
  }

  @Post('/')
  @NoCustomerData('the agent definition the team wrote')
  @RequireApiKeyOutsideDevelopment()
  @OAuthAccessible()
  @ExternalApiAccessible()
  @KeylessAccessible()
  @SdkGroupName('Agents')
  @SdkMethodName('create')
  @ApiResponse(AgentResponseDto, 201)
  @ApiOperation({
    summary: 'Create an agent',
    description:
      'Create an agent scoped to the current environment. The identifier must be unique per environment. ' +
      'Set `runtime` to `managed` and supply `managedRuntime` to provision a provider-hosted agent brain.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  @UseFilters(AgentRuntimeExceptionFilter)
  createAgent(
    @UserSession() user: UserSessionData,
    @Body() body: CreateAgentRequestDto,
    @Headers(NOVU_ANALYTICS_SOURCE_HEADER) analyticsSourceHeader?: string
  ): Promise<AgentResponseDto> {
    return this.createAgentUsecase.execute(
      CreateAgentCommand.create({
        userId: user._id,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        name: body.name,
        identifier: body.identifier,
        description: body.description,
        active: body.active,
        runtime: body.runtime,
        managedRuntime: body.managedRuntime,
        analyticsSource: isAgentAnalyticsSource(analyticsSourceHeader) ? analyticsSourceHeader : undefined,
      })
    );
  }

  @Get('/')
  @NoCustomerData('agent definitions the team wrote')
  @OAuthAccessible()
  @ExternalApiAccessible()
  @KeylessAccessible()
  @SdkGroupName('Agents')
  @SdkMethodName('list')
  @ApiResponse(ListAgentsResponseDto)
  @ApiOperation({
    summary: 'List all agents',
    description:
      'Retrieve a cursor-paginated list of agents for the current environment. Use **after**, **before**, **limit**, **orderBy**, and **orderDirection** query parameters.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  listAgents(@UserSession() user: UserSessionData, @Query() query: ListAgentsQueryDto): Promise<ListAgentsResponseDto> {
    return this.listAgentsUsecase.execute(
      ListAgentsCommand.create({
        user,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        limit: Number(query.limit || '10'),
        after: query.after,
        before: query.before,
        orderDirection: query.orderDirection || DirectionEnum.DESC,
        orderBy: query.orderBy || '_id',
        includeCursor: query.includeCursor,
        identifier: query.identifier,
      })
    );
  }

  @Put('/:identifier/bridge')
  @NoCustomerData('the agent definition the team wrote')
  @SdkGroupName('Agents')
  @SdkMethodName('updateBridge')
  @ApiResponse(AgentResponseDto)
  @ApiOperation({
    summary: 'Update an agent bridge',
    description:
      'Update the bridge URL configuration for an agent. Used by the CLI to register dev tunnel URLs. Refuses to activate dev bridges on production environments.',
  })
  @ApiNotFoundResponse({
    description: 'The agent was not found.',
  })
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  @UseGuards(BridgeUrlRoleGuard)
  updateAgentBridge(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Body() body: UpdateAgentBridgeRequestDto
  ): Promise<AgentResponseDto> {
    return this.updateAgentUsecase.execute(
      UpdateAgentCommand.create({
        userId: user._id,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
        bridgeUrl: body.bridgeUrl,
        devBridgeUrl: body.devBridgeUrl,
        devBridgeActive: body.devBridgeActive,
      })
    );
  }

  @Get('/:identifier')
  @NoCustomerData('the agent definition the team wrote')
  @OAuthAccessible()
  @ExternalApiAccessible()
  @SdkGroupName('Agents')
  @SdkMethodName('retrieve')
  @ApiResponse(AgentResponseDto)
  @ApiOperation({
    summary: 'Retrieve an agent',
    description: 'Retrieve an agent by its external identifier (not the internal MongoDB id).',
  })
  @ApiNotFoundResponse({
    description: 'The agent was not found.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  getAgent(@UserSession() user: UserSessionData, @Param('identifier') identifier: string): Promise<AgentResponseDto> {
    return this.getAgentUsecase.execute(
      GetAgentCommand.create({
        userId: user._id,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
      })
    );
  }

  @Get('/:identifier/usage')
  @NoCustomerData('the workflows that use the agent')
  @ApiExcludeEndpoint()
  @ApiResponse(GetAgentUsageResponseDto)
  @ApiOperation({
    summary: 'Get agent usage',
    description: 'Returns workflows in the current environment that have this agent assigned.',
  })
  @ApiNotFoundResponse({
    description: 'The agent was not found.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  getAgentUsage(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string
  ): Promise<GetAgentUsageResponseDto> {
    return this.getAgentUsageUsecase.execute(
      GetAgentUsageCommand.create({
        userId: user._id,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
      })
    );
  }

  @Get('/:identifier/web-chat-hash')
  @NoCustomerData('the web chat hmac hash for the agent')
  @ApiExcludeEndpoint()
  @ApiOperation({
    summary: 'Get dashboard web chat agent hash',
    description:
      'Returns the web chat `agentHash` the dashboard tester uses when the agent web chat integration has HMAC enabled.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  getAgentWebChatHash(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string
  ): Promise<AgentWebChatHashResponseDto> {
    return this.getAgentWebChatHashUsecase.execute(
      GetAgentWebChatHashCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
      })
    );
  }

  @Patch('/:identifier')
  @NoCustomerData('the agent definition the team wrote')
  @OAuthAccessible()
  @ExternalApiAccessible()
  @SdkGroupName('Agents')
  @SdkMethodName('update')
  @ApiResponse(AgentResponseDto)
  @ApiOperation({
    summary: 'Update an agent',
    description: 'Update an agent by its external identifier.',
  })
  @ApiNotFoundResponse({
    description: 'The agent was not found.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  @UseGuards(BridgeUrlRoleGuard)
  updateAgent(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Body() body: UpdateAgentRequestDto
  ): Promise<AgentResponseDto> {
    return this.updateAgentUsecase.execute(
      UpdateAgentCommand.create({
        userId: user._id,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
        name: body.name,
        description: body.description,
        active: body.active,
        behavior: body.behavior,
        bridgeUrl: body.bridgeUrl,
        devBridgeUrl: body.devBridgeUrl,
        devBridgeActive: body.devBridgeActive,
      })
    );
  }

  @Delete('/:identifier')
  @NoCustomerData('no body')
  @RequireApiKeyOutsideDevelopment()
  @OAuthAccessible()
  @ExternalApiAccessible()
  @SdkGroupName('Agents')
  @SdkMethodName('delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete an agent',
    description:
      'Delete an agent by identifier, remove all agent-integration links, and clear the agent assignment from any workflows that reference it. ' +
      'For managed-runtime agents, pass `deleteFromProvider=true` to also archive the agent on the provider side (e.g. Anthropic). ' +
      'By default only the Novu record is deleted and the provider agent is left intact.',
  })
  @ApiNoContentResponse({
    description: 'The agent was deleted.',
  })
  @ApiNotFoundResponse({
    description: 'The agent was not found.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  deleteAgent(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Query('deleteFromProvider') deleteFromProvider?: string
  ): Promise<void> {
    return this.deleteAgentUsecase.execute(
      DeleteAgentCommand.create({
        userId: user._id,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        identifier,
        deleteFromProvider: deleteFromProvider === 'true',
      })
    );
  }
}
