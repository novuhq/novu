import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiExcludeController } from '@nestjs/swagger';
import { NoCustomerData, SubscriberTokensRequirement } from '@novu/application-generic';
import { ignoreNewRelicTransaction } from '../auth/services/passport/newrelic.util';
import { SubscriberSession } from '../shared/framework/user.decorator';
import {
  UpdateSubscriberOnlineStateRequestDto,
  UpdateSubscriberOnlineStateResponseDto,
} from './dtos/subscriber-online-state.dto';
import { StatelessSubscriberSession, SUBSCRIBER_JWT_STATELESS_STRATEGY } from './subscriber-jwt-stateless.strategy';
import { SubscriberPresenceAuthGuard } from './subscriber-presence-auth.guard';
import { UpdateSubscriberOnlineStateCommand } from './usecases/update-subscriber-online-state/update-subscriber-online-state.command';
import { UpdateSubscriberOnlineState } from './usecases/update-subscriber-online-state/update-subscriber-online-state.usecase';

@Controller('/internal')
@ApiExcludeController()
export class InternalController {
  constructor(
    private readonly updateSubscriberOnlineStateUsecase: UpdateSubscriberOnlineState,
    private readonly subscriberTokensRequirement: SubscriberTokensRequirement
  ) {}

  @Get('/subscriber-tokens-requirement')
  @NoCustomerData('whether subscriber tokens are required')
  @UseGuards(AuthGuard(SUBSCRIBER_JWT_STATELESS_STRATEGY))
  async getSubscriberTokensRequirement(
    @SubscriberSession() subscriberSession: StatelessSubscriberSession
  ): Promise<{ required: boolean }> {
    // The socket worker caches this answer for 60 s, so a second cache here would double how long a change takes
    const required = await this.subscriberTokensRequirement.isRequired(
      { organizationId: subscriberSession._organizationId, environmentId: subscriberSession._environmentId },
      { fresh: true }
    );

    // The socket worker calls this on most connections, so only failed calls are kept in New Relic
    ignoreNewRelicTransaction();

    return { required };
  }

  @Post('/subscriber-online-state')
  @NoCustomerData('an acknowledgement')
  // Stateless guard: called on every socket connect/disconnect, so it must not load the subscriber
  @UseGuards(SubscriberPresenceAuthGuard)
  @HttpCode(HttpStatus.OK)
  async updateSubscriberOnlineState(
    @Body() body: UpdateSubscriberOnlineStateRequestDto,
    @SubscriberSession() subscriberSession: StatelessSubscriberSession
  ): Promise<UpdateSubscriberOnlineStateResponseDto> {
    const command = UpdateSubscriberOnlineStateCommand.create({
      subscriberId: subscriberSession.subscriberId,
      environmentId: subscriberSession._environmentId,
      isOnline: body.isOnline,
      timestamp: body.timestamp ?? Date.now(),
    });

    return await this.updateSubscriberOnlineStateUsecase.execute(command);
  }
}
