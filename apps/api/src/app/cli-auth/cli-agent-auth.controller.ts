import { Controller, Post } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, PermissionsEnum, UserSessionData } from '@novu/shared';

import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ThrottlerCategory } from '../rate-limiting/guards';
import { ApiCommonResponses, ApiResponse } from '../shared/framework/response.decorator';
import { UserSession } from '../shared/framework/user.decorator';
import { CreateAgentTokenResponseDto } from './dtos/agent-token.dto';
import { CreateAgentTokenCommand } from './usecases/create-agent-token/create-agent-token.command';
import { CreateAgentToken } from './usecases/create-agent-token/create-agent-token.usecase';

/**
 * Where the dashboard gets the short-lived token it puts in the agent setup prompt. Only a dashboard session
 * can ask: an `Agent` token can't mint another, because the route isn't marked `@AgentAccessible()`.
 */
@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@ApiCommonResponses()
@Controller('/cli/agent-tokens')
@ApiTags('CLI Auth')
@ApiExcludeController()
export class CliAgentAuthController {
  constructor(private readonly createAgentTokenUsecase: CreateAgentToken) {}

  @Post('/')
  @RequireAuthentication()
  // The token writes workflows as this member, so a member who can't write them can't get one.
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  @ApiResponse(CreateAgentTokenResponseDto, 201)
  async createAgentToken(@UserSession() user: UserSessionData): Promise<CreateAgentTokenResponseDto> {
    return this.createAgentTokenUsecase.execute(
      CreateAgentTokenCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        impersonatorId: user.impersonatorId,
      })
    );
  }
}
