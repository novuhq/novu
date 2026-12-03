import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, PermissionsEnum, UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../../../../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../../../../auth/framework/external-api.decorator';
import { ThrottlerCategory } from '../../../../rate-limiting/guards';
import { ApiCommonResponses, ApiNotFoundResponse, ApiResponse } from '../../../../shared/framework/response.decorator';
import { SdkGroupName, SdkMethodName } from '../../../../shared/framework/swagger/sdk.decorators';
import { UserSession } from '../../../../shared/framework/user.decorator';
import {
  PlatformApiProxyRequestDto,
  PlatformApiProxyResponseDto,
  PlatformUserSubscriberResponseDto,
} from './platform-api.dto';
import { PlatformApiProxyService } from './platform-api-proxy.service';

@ThrottlerCategory(ApiRateLimitCategoryEnum.GLOBAL)
@ApiCommonResponses()
@Controller('/agents')
@ApiTags('Agents')
@SdkGroupName('Agents.Integrations')
@RequireAuthentication()
export class PlatformApiController {
  constructor(private readonly platformApiProxy: PlatformApiProxyService) {}

  @Post('/:identifier/integrations/:integrationIdentifier/platform-api')
  @HttpCode(HttpStatus.OK)
  @ExternalApiAccessible()
  @SdkMethodName('callPlatformApi')
  @ApiResponse(PlatformApiProxyResponseDto)
  @ApiOperation({
    summary: "Call the platform's API through an agent integration",
    description:
      "Calls the chat platform's own API (e.g. Slack `chat.unfurl`) with the credentials Novu holds for the " +
      "integration. The platform's status and body come back unchanged. Available for agents connected through " +
      'your own app, behind platform events.',
  })
  @ApiParam({ name: 'identifier', description: 'Agent identifier.' })
  @ApiParam({ name: 'integrationIdentifier', description: 'Integration identifier.' })
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  callPlatformApi(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Param('integrationIdentifier') integrationIdentifier: string,
    @Body() body: PlatformApiProxyRequestDto
  ): Promise<PlatformApiProxyResponseDto> {
    return this.platformApiProxy.call(
      {
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        agentIdentifier: identifier,
        integrationIdentifier,
      },
      body
    );
  }

  @Get('/:identifier/integrations/:integrationIdentifier/platform-users/:platformUserId/subscriber')
  @ExternalApiAccessible()
  @SdkMethodName('resolvePlatformUserSubscriber')
  @ApiResponse(PlatformUserSubscriberResponseDto)
  @ApiNotFoundResponse({ description: 'No subscriber is linked to the platform user.' })
  @ApiOperation({
    summary: 'Find the subscriber linked to a platform user',
    description: 'Returns the subscriber linked to a platform user id (e.g. Slack `U123`) on an agent integration.',
  })
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  resolvePlatformUserSubscriber(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Param('integrationIdentifier') integrationIdentifier: string,
    @Param('platformUserId') platformUserId: string
  ): Promise<PlatformUserSubscriberResponseDto> {
    return this.platformApiProxy.resolveSubscriber(
      {
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        agentIdentifier: identifier,
        integrationIdentifier,
      },
      platformUserId
    );
  }
}
