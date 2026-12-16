import { BadRequestException, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, CLI_USER_CODE_PATTERN, PermissionsEnum, UserSessionData } from '@novu/shared';

import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ThrottlerCategory } from '../rate-limiting/guards';
import { ApiCommonResponses, ApiResponse } from '../shared/framework/response.decorator';
import { UserSession } from '../shared/framework/user.decorator';
import { ApproveCliDeviceSessionResponseDto, CliAgentDeviceSessionResponseDto } from './dtos/cli-device-session.dto';
import { ApproveAgentDeviceSessionCommand } from './usecases/approve-agent-device-session/approve-agent-device-session.command';
import { ApproveAgentDeviceSession } from './usecases/approve-agent-device-session/approve-agent-device-session.usecase';
import { GetAgentDeviceSession } from './usecases/get-agent-device-session/get-agent-device-session.usecase';

/**
 * The dashboard's side of a coding agent's sign-in: a signed-in member reads and approves the session waiting
 * under the user code in their link. The agent's CLI creates and polls it on `/cli/device-sessions`.
 */
@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@ApiCommonResponses()
@Controller('/cli/agent-sessions')
@ApiTags('CLI Auth')
@ApiExcludeController()
export class CliAgentAuthController {
  constructor(
    private readonly getAgentDeviceSessionUsecase: GetAgentDeviceSession,
    private readonly approveAgentDeviceSessionUsecase: ApproveAgentDeviceSession
  ) {}

  @Get('/:userCode')
  @RequireAuthentication()
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  @ApiResponse(CliAgentDeviceSessionResponseDto, 200)
  async getAgentDeviceSession(@Param('userCode') userCode: string): Promise<CliAgentDeviceSessionResponseDto> {
    return this.getAgentDeviceSessionUsecase.execute(parseUserCode(userCode));
  }

  @Post('/:userCode/approve')
  @HttpCode(HttpStatus.OK)
  @RequireAuthentication()
  // The token writes workflows as this member, so a member who can't write them can't hand one out.
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  @ApiResponse(ApproveCliDeviceSessionResponseDto, 200)
  async approveAgentDeviceSession(
    @UserSession() user: UserSessionData,
    @Param('userCode') userCode: string
  ): Promise<ApproveCliDeviceSessionResponseDto> {
    return this.approveAgentDeviceSessionUsecase.execute(
      ApproveAgentDeviceSessionCommand.create({
        userCode: parseUserCode(userCode),
        userId: user._id,
        organizationId: user.organizationId,
        userEmail: user.email ?? null,
        userFirstName: user.firstName ?? null,
        userLastName: user.lastName ?? null,
        impersonatorId: user.impersonatorId,
      })
    );
  }
}

/** Codes are shown in upper case, but a pasted or retyped one may not be. */
function parseUserCode(input: string): string {
  const userCode = input.trim().toUpperCase();
  if (!CLI_USER_CODE_PATTERN.test(userCode)) {
    throw new BadRequestException('Invalid code');
  }

  return userCode;
}
