import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { NoCustomerData, RequirePermissions } from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, PermissionsEnum, UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../../../../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../../../../auth/framework/external-api.decorator';
import { ThrottlerCategory } from '../../../../rate-limiting/guards';
import { ApiCommonResponses, ApiResponse } from '../../../../shared/framework/response.decorator';
import { SdkGroupName, SdkMethodName } from '../../../../shared/framework/swagger/sdk.decorators';
import { UserSession } from '../../../../shared/framework/user.decorator';
import { SubscribeToThreadRequestDto, SubscribeToThreadResponseDto } from './thread-subscription.dto';
import { ThreadSubscriptionsService } from './thread-subscriptions.service';

@ThrottlerCategory(ApiRateLimitCategoryEnum.GLOBAL)
@ApiCommonResponses()
@Controller('/agents')
@ApiTags('Agents')
@SdkGroupName('Agents.Integrations')
@RequireAuthentication()
export class ThreadSubscriptionsController {
  constructor(private readonly threadSubscriptions: ThreadSubscriptionsService) {}

  @Post('/:identifier/integrations/:integrationIdentifier/thread-subscriptions')
  @NoCustomerData('only that the thread is followed')
  @HttpCode(HttpStatus.OK)
  @ExternalApiAccessible()
  @SdkMethodName('subscribeToThread')
  @ApiResponse(SubscribeToThreadResponseDto)
  @ApiOperation({
    summary: 'Make the agent follow a thread',
    description:
      'Starts a conversation from a channel message that did not mention the agent. The message goes to `onMessage`, ' +
      'and so does every later message in its thread, whatever the reply policy. Subscribing to the same message ' +
      'again does nothing. Slack only, for agents connected through your own app, behind platform events.',
  })
  @ApiParam({ name: 'identifier', description: 'Agent identifier.' })
  @ApiParam({ name: 'integrationIdentifier', description: 'Integration identifier.' })
  @RequirePermissions(PermissionsEnum.AGENT_WRITE)
  subscribeToThread(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Param('integrationIdentifier') integrationIdentifier: string,
    @Body() body: SubscribeToThreadRequestDto
  ): Promise<SubscribeToThreadResponseDto> {
    return this.threadSubscriptions.subscribe(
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
