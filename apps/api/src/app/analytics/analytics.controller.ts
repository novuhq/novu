import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import {
  AnalyticsService,
  ExternalApiAccessible,
  NoCustomerData,
  SkipPermissionsCheck,
  UserSession,
} from '@novu/application-generic';
import { UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../auth/framework/auth.decorator';

@Controller({
  path: 'telemetry',
})
@SkipThrottle()
@RequireAuthentication()
@ApiExcludeController()
export class AnalyticsController {
  constructor(private analyticsService: AnalyticsService) {}

  @Post('/measure')
  @NoCustomerData('an acknowledgement')
  @ExternalApiAccessible()
  @SkipPermissionsCheck()
  async trackEvent(
    @Body('event') event: string,
    @Body('data') data: Record<string, unknown> = {},
    @UserSession() user: UserSessionData
  ): Promise<{ success: boolean }> {
    this.analyticsService.track(event, user._id, {
      ...data,
      _organization: user?.organizationId,
    });

    return {
      success: true,
    };
  }

  @Post('/identify')
  @NoCustomerData('no body')
  @ExternalApiAccessible()
  @HttpCode(HttpStatus.NO_CONTENT)
  @SkipPermissionsCheck()
  // biome-ignore lint/suspicious/noExplicitAny: the dashboard's identify payload is not typed
  async identifyUser(@Body() body: any, @UserSession() user: UserSessionData) {
    if (body.anonymousId) {
      this.analyticsService.alias(body.anonymousId, user._id);
    }

    this.analyticsService.upsertUser(user, user._id, {
      organizationType: body.organizationType,
      companySize: body.companySize,
      jobTitle: body.jobTitle,
    });

    this.analyticsService.updateGroup(user._id, user.organizationId, {
      organizationType: body.organizationType,
      companySize: body.companySize,
      jobTitle: body.jobTitle,
    });
  }
}
