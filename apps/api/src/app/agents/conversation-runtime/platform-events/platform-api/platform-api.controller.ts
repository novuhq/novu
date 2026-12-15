import { Body, Controller, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '@novu/application-generic';
import { ApiRateLimitCategoryEnum, PermissionsEnum, UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../../../../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../../../../auth/framework/external-api.decorator';
import { ThrottlerCategory } from '../../../../rate-limiting/guards';
import type { AnalyticsLogsRequest } from '../../../../shared/framework/analytics-logs.guard';
import { ApiCommonResponses, ApiResponse } from '../../../../shared/framework/response.decorator';
import { SdkGroupName, SdkMethodName } from '../../../../shared/framework/swagger/sdk.decorators';
import { UserSession } from '../../../../shared/framework/user.decorator';
import { getApiKeyLast4 } from '../../../../shared/utils/api-key-last4';
import { getClientIp } from '../../../../shared/utils/client-ip';
import { stripQuery } from '../../../../shared/utils/mappers';
import { getRequestId } from '../../../../shared/utils/request-transaction.util';
import { sanitizeLogId, toNovuErrorBody } from '../../request-logs/agent-request-log.util';
import { AgentRequestLogWriter } from '../../request-logs/agent-request-log.writer';
import { PlatformApiProxyRequestDto, PlatformApiProxyResponseDto } from './platform-api.dto';
import { PlatformApiCallInfo, PlatformApiProxyService } from './platform-api-proxy.service';

/** Sent by `ctx.platformApi` in `onPlatformEvent`: the webhook row's transaction id, so the call is listed with it. */
export const PLATFORM_API_TRANSACTION_ID_HEADER = 'novu-transaction-id';

const PLATFORM_API_URL_PATTERN = '/v1/agents/:identifier/integrations/:integrationIdentifier/platform-api';

@ThrottlerCategory(ApiRateLimitCategoryEnum.GLOBAL)
@ApiCommonResponses()
@Controller('/agents')
@ApiTags('Agents')
@SdkGroupName('Agents.Integrations')
@RequireAuthentication()
export class PlatformApiController {
  constructor(
    private readonly platformApiProxy: PlatformApiProxyService,
    private readonly requestLogWriter: AgentRequestLogWriter
  ) {}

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
  async callPlatformApi(
    @UserSession() user: UserSessionData,
    @Param('identifier') identifier: string,
    @Param('integrationIdentifier') integrationIdentifier: string,
    @Body() body: PlatformApiProxyRequestDto,
    @Req() req: AnalyticsLogsRequest
  ): Promise<PlatformApiProxyResponseDto> {
    const scope = {
      environmentId: user.environmentId,
      organizationId: user.organizationId,
      agentIdentifier: identifier,
      integrationIdentifier,
    };

    if (!AgentRequestLogWriter.isAnalyticsLogsEnabled()) {
      return this.platformApiProxy.call(scope, body);
    }

    // This route writes its own row, with both bodies and the platform's outcome, in place of the generic one.
    req._agentRequestLogged = true;
    const startedAt = Date.now();
    const info: PlatformApiCallInfo = {};
    const writeRow = (novuStatus: number, responseBody: unknown) =>
      void this.requestLogWriter.writePlatformApiCall({
        requestId: getRequestId(req),
        startedAt,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        authType: user.scheme ?? '',
        apiKeyLast4: getApiKeyLast4(req),
        url: stripQuery(req.originalUrl),
        // Fixed, not req.route.path: that one carries API_CONTEXT_PATH, and the dashboard recognises this pattern.
        urlPattern: PLATFORM_API_URL_PATTERN,
        hostname: req.hostname,
        ip: getClientIp(req) ?? '',
        userAgent: req.headers['user-agent'] ?? '',
        transactionId: sanitizeLogId(req.headers[PLATFORM_API_TRANSACTION_ID_HEADER]),
        platform: info.platform,
        apiMethod: body?.path?.replace(/^\/+/, ''),
        requestBody: body,
        responseBody,
        novuStatus,
        platformStatus: info.platformStatus,
        outcome: info.outcome,
        timedOut: info.timedOut,
      });

    try {
      const result = await this.platformApiProxy.call(scope, body, info);
      writeRow(HttpStatus.OK, result);

      return result;
    } catch (err) {
      const errorBody = toNovuErrorBody(err);
      writeRow(errorBody.statusCode, errorBody);

      throw err;
    }
  }
}
