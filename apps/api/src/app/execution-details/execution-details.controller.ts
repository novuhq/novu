import { ClassSerializerInterceptor, Controller, Get, Query, UseInterceptors } from '@nestjs/common';
import { ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { arrayOf, RequirePermissions, SensitiveResource } from '@novu/application-generic';
import { PermissionsEnum, UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../auth/framework/external-api.decorator';
import { ApiCommonResponses, ApiResponse } from '../shared/framework/response.decorator';
import { UserSession } from '../shared/framework/user.decorator';
import { canReadRawTraces } from '../shared/utils/auth.utils';
import { ExecutionDetailsRequestDto } from './dtos/execution-details-request.dto';
import { ExecutionDetailsWithRawResponseDto } from './dtos/execution-details-response.dto';
import { ExecutionDetailsWithRawResponseDtoRedactor } from './dtos/execution-details-response.dto.redactor';
import { GetExecutionDetails, GetExecutionDetailsCommand } from './usecases/get-execution-details';

@ApiCommonResponses()
@Controller('/execution-details')
@UseInterceptors(ClassSerializerInterceptor)
@RequireAuthentication()
@ApiTags('Execution Details')
@ApiExcludeController()
export class ExecutionDetailsController {
  constructor(private getExecutionDetails: GetExecutionDetails) {}

  @Get('/')
  @SensitiveResource(arrayOf(ExecutionDetailsWithRawResponseDtoRedactor))
  @ApiOperation({
    summary: 'Get execution details',
  })
  @ApiResponse(ExecutionDetailsWithRawResponseDto, 200, true)
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.NOTIFICATION_READ)
  async getExecutionDetailsForNotification(
    @UserSession() user: UserSessionData,
    @Query() query: ExecutionDetailsRequestDto
  ): Promise<ExecutionDetailsWithRawResponseDto[]> {
    return this.getExecutionDetails.execute(
      GetExecutionDetailsCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        notificationId: query.notificationId,
        subscriberId: query.subscriberId,
        includeRawTraces: canReadRawTraces(user.scheme),
      })
    );
  }
}
