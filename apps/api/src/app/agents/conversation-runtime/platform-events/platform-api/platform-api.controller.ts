import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import {
  NoCustomerData,
  RedactionInterceptor,
  type RedactionRequest,
  RequirePermissions,
} from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, PermissionsEnum, UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../../../../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../../../../auth/framework/external-api.decorator';
import { ThrottlerCategory } from '../../../../rate-limiting/guards';
import { ApiCommonResponses, ApiResponse } from '../../../../shared/framework/response.decorator';
import { SdkGroupName, SdkMethodName } from '../../../../shared/framework/swagger/sdk.decorators';
import { UserSession } from '../../../../shared/framework/user.decorator';
import { PlatformApiProxyRequestDto, PlatformApiProxyResponseDto } from './platform-api.dto';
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
  @NoCustomerData('nothing to a caller Hide restricts: they get a 403 before the platform is called')
  @UseInterceptors(RedactionInterceptor)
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
    @Req() request: RedactionRequest,
    @Param('identifier') identifier: string,
    @Param('integrationIdentifier') integrationIdentifier: string,
    @Body() body: PlatformApiProxyRequestDto
  ): Promise<PlatformApiProxyResponseDto> {
    /*
     * The platform's answer can hold any message or profile, in a shape Novu doesn't know, so it can't be masked, and
     * the call itself acts as the bot. Owners, Admins and API keys, such as a bridge's `ctx.platformApi`, still call it.
     */
    if (request.redactionPolicy?.restricted) {
      throw new ForbiddenException(
        "The platform API can't be called while Hide is on for your role. Owners and Admins can call it."
      );
    }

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
}
