import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import { ApiExcludeController, ApiOperation } from '@nestjs/swagger';
import { NoCustomerData, RequirePermissions, SensitiveResource } from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, PermissionsEnum, UserSessionData } from '@novu/shared';
import type { Request } from 'express';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../auth/framework/external-api.decorator';
import { ThrottlerCategory } from '../rate-limiting/guards';
import { ApiCommonResponses } from '../shared/framework/response.decorator';
import { KeylessAccessible } from '../shared/framework/swagger/keyless.security';
import { UserSession } from '../shared/framework/user.decorator';
import { getClientIp } from '../shared/utils/client-ip';
import { HumanAgentQueryDto } from './dtos/human-agent.dto';
import {
  type ConnectCodeResponseDto,
  ConnectCodeStatusRequestDto,
  type ConnectCodeStatusResponseDto,
  ConnectHostRequestDto,
  type ConnectHostResponseDto,
  CreateConnectCodeRequestDto,
  type HumanHostStatusResponseDto,
} from './dtos/human-host.dto';
import { HumanHostStatusResponseDtoRedactor } from './dtos/human-host.dto.redactor';
import {
  AGENT_INBOX_HOST_HEADER,
  AGENT_INBOX_VIA_HEADER,
  HumanHostStatusService,
  readHostId,
  readHostVia,
} from './services/human-host-status.service';
import { HumanInboxService } from './services/human-inbox.service';
import { ConnectHostCommand } from './usecases/connect-host/connect-host.command';
import { ConnectHost } from './usecases/connect-host/connect-host.usecase';
import { CreateConnectCodeCommand } from './usecases/create-connect-code/create-connect-code.command';
import { CreateConnectCode } from './usecases/create-connect-code/create-connect-code.usecase';
import { GetConnectCodeStatusCommand } from './usecases/get-connect-code-status/get-connect-code-status.command';
import { GetConnectCodeStatus } from './usecases/get-connect-code-status/get-connect-code-status.usecase';

/**
 * The hosts of the relay agent: a one-time code for one more host to connect with, what became of such a
 * code, and whether any host is connected and when it last checked the inbox.
 */
@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@Controller('/human/agent')
@UseInterceptors(ClassSerializerInterceptor)
@ApiExcludeController()
@RequireAuthentication()
export class HumanHostsController {
  constructor(
    private readonly createConnectCodeUsecase: CreateConnectCode,
    private readonly getConnectCodeStatusUsecase: GetConnectCodeStatus,
    private readonly inbox: HumanInboxService,
    private readonly hostStatus: HumanHostStatusService
  ) {}

  /**
   * The code for `agentinbox connect <handle> --code <code>`. It hands out this environment's key, so
   * asking for one takes the right to read that key.
   */
  @Post('/connect-codes')
  @NoCustomerData('a one-time connect code for the agent and its expiry')
  @HttpCode(HttpStatus.OK)
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.API_KEY_READ)
  createConnectCode(
    @UserSession() user: UserSessionData,
    @Body() body: CreateConnectCodeRequestDto
  ): Promise<ConnectCodeResponseDto> {
    return this.createConnectCodeUsecase.execute(
      CreateConnectCodeCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        agentIdentifier: body.agentIdentifier,
        handle: body.handle,
        host: body.host,
      })
    );
  }

  /**
   * What became of one of the agent's codes: `unused`, `used` or `expired`. The dashboard asks while it
   * shows the code, to tell a host that used it. It only reads, so asking is never a wrong try; it takes the
   * same right as asking for a code, and any code that isn't the agent's own is a 404. A POST, so the code
   * travels in the body: an unused one works as a key, and an address ends up in logs.
   */
  @Post('/connect-codes/status')
  @NoCustomerData('whether a connect code was used or expired')
  @HttpCode(HttpStatus.OK)
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.API_KEY_READ)
  getConnectCodeStatus(
    @UserSession() user: UserSessionData,
    @Body() body: ConnectCodeStatusRequestDto
  ): Promise<ConnectCodeStatusResponseDto> {
    return this.getConnectCodeStatusUsecase.execute(
      GetConnectCodeStatusCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        agentIdentifier: body.agentIdentifier,
        handle: body.handle,
        code: body.code,
      })
    );
  }

  @Get('/hosts')
  @SensitiveResource(HumanHostStatusResponseDtoRedactor)
  @KeylessAccessible()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.AGENT_READ)
  async getHosts(
    @UserSession() user: UserSessionData,
    @Query() query: HumanAgentQueryDto
  ): Promise<HumanHostStatusResponseDto> {
    const scope = { environmentId: user.environmentId, organizationId: user.organizationId };
    const agent = await this.inbox.resolveRelayAgent(scope, query.agentIdentifier);

    return this.hostStatus.describe(scope, agent);
  }
}

/**
 * Public: `agentinbox connect`, or a host's own plugin, trades a one-time code for the key of the agent's
 * account. The code is the only credential. Each one works once, and each network can send only so many wrong codes at a time.
 */
@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@ApiCommonResponses()
@Controller('/human/connect')
@ApiExcludeController()
export class HumanConnectPublicController {
  constructor(private readonly connectHostUsecase: ConnectHost) {}

  @Post('/')
  @NoCustomerData('the environment api key and the agent it connects to')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Connect a host to an agent with a one-time code from agentinbox.md' })
  connect(
    @Body() body: ConnectHostRequestDto,
    @Req() request: Request,
    @Headers(AGENT_INBOX_HOST_HEADER) host?: string,
    @Headers(AGENT_INBOX_VIA_HEADER) via?: string
  ): Promise<ConnectHostResponseDto> {
    return this.connectHostUsecase.execute(
      ConnectHostCommand.create({
        agent: body.agent,
        code: body.code,
        clientIp: getClientIp(request),
        host: readHostId(host),
        via: readHostVia(via),
      })
    );
  }
}
