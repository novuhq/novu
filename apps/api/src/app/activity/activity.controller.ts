import { ClassSerializerInterceptor, Controller, Get, Param, Post, Query, Req, UseInterceptors } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation } from '@nestjs/swagger';
import {
  FeatureFlagsService,
  RequirePermissions,
  ResourceCategory,
  SensitiveResource,
  UserSession,
} from '@novu/application-generic';
import { PermissionsEnum, ResourceEnum, UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible, OAuthAccessible } from '../auth/framework/external-api.decorator';
import { TriggerEventResponseDto } from '../events/dtos';
import { checkTriggerKillSwitch } from '../events/utils/trigger-kill-switch';
import { AnalyticsStrategyEnum, LogAnalytics } from '../shared/framework/analytics-logs.interceptor';
import { ApiCommonResponses, ApiOkResponse, ApiResponse } from '../shared/framework/response.decorator';
import { SdkGroupName, SdkMethodName } from '../shared/framework/swagger/sdk.decorators';
import { RequestWithReqId } from '../shared/middleware/request-id.middleware';
import { canReadRawTraces } from '../shared/utils/auth.utils';
import { GetChartsRequestDto } from './dtos/get-charts.request.dto';
import { GetChartsResponseDto } from './dtos/get-charts.response.dto';
import { GetRequestResponseDto } from './dtos/get-request.response.dto';
import { GetRequestResponseDtoRedactor } from './dtos/get-request.response.dto.redactor';
import { GetRequestsDto } from './dtos/get-requests.dto';
import { GetRequestsResponseDto } from './dtos/get-requests.response.dto';
import { GetRequestsResponseDtoRedactor } from './dtos/get-requests.response.dto.redactor';
import { GetWorkflowRunResponseDto } from './dtos/workflow-run-response.dto';
import { GetWorkflowRunResponseDtoRedactor } from './dtos/workflow-run-response.dto.redactor';
import { GetWorkflowRunsRequestDto } from './dtos/workflow-runs-request.dto';
import { GetWorkflowRunsResponseDto } from './dtos/workflow-runs-response.dto';
import { GetWorkflowRunsResponseDtoRedactor } from './dtos/workflow-runs-response.dto.redactor';
import { GetChartsCommand } from './usecases/get-charts/get-charts.command';
import { GetCharts } from './usecases/get-charts/get-charts.usecase';
import { GetRequestCommand } from './usecases/get-request/get-request.command';
import { GetRequest } from './usecases/get-request/get-request.usecase';
import { GetRequestsCommand } from './usecases/get-requests/get-requests.command';
import { GetRequests } from './usecases/get-requests/get-requests.usecase';
import { GetWorkflowRunCommand } from './usecases/get-workflow-run/get-workflow-run.command';
import { GetWorkflowRun } from './usecases/get-workflow-run/get-workflow-run.usecase';
import { GetWorkflowRunsCommand } from './usecases/get-workflow-runs/get-workflow-runs.command';
import { GetWorkflowRuns } from './usecases/get-workflow-runs/get-workflow-runs.usecase';
import { ResendWorkflowRunCommand } from './usecases/resend-workflow-run/resend-workflow-run.command';
import { ResendWorkflowRun } from './usecases/resend-workflow-run/resend-workflow-run.usecase';

@Controller('/activity')
@UseInterceptors(ClassSerializerInterceptor)
@RequireAuthentication()
@SdkGroupName('Activity')
export class ActivityController {
  constructor(
    private getRequestsUsecase: GetRequests,
    private getWorkflowRunsUsecase: GetWorkflowRuns,
    private getWorkflowRunUsecase: GetWorkflowRun,
    private getRequestUsecase: GetRequest,
    private getChartsUsecase: GetCharts,
    private resendWorkflowRunUsecase: ResendWorkflowRun,
    private featureFlagsService: FeatureFlagsService
  ) {}

  @Get('requests')
  @SensitiveResource(GetRequestsResponseDtoRedactor)
  @ExternalApiAccessible()
  @OAuthAccessible()
  @ApiCommonResponses()
  @ApiOkResponse({ type: GetRequestsResponseDto })
  @RequirePermissions(PermissionsEnum.NOTIFICATION_READ)
  @SdkGroupName('Activity.Requests')
  @SdkMethodName('list')
  @ApiOperation({
    summary: 'List activity requests',
    description: 'Retrieve a list of activity requests with optional filtering and pagination.',
  })
  async getLogs(@UserSession() user: UserSessionData, @Query() query: GetRequestsDto): Promise<GetRequestsResponseDto> {
    return this.getRequestsUsecase.execute(
      GetRequestsCommand.create({
        ...query,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        createdGte: query.createdGte,
      })
    );
  }

  @Get('requests/:requestId')
  @SensitiveResource(GetRequestResponseDtoRedactor)
  @ExternalApiAccessible()
  @OAuthAccessible()
  @ApiCommonResponses()
  @ApiResponse(GetRequestResponseDto)
  @RequirePermissions(PermissionsEnum.NOTIFICATION_READ)
  @SdkGroupName('Activity.Requests')
  @SdkMethodName('retrieve')
  @ApiOperation({
    summary: 'Retrieve activity request',
    description: 'Retrieve detailed traces and information for a specific activity request by ID.',
  })
  async getRequestTraces(@UserSession() user, @Param('requestId') requestId: string): Promise<GetRequestResponseDto> {
    return this.getRequestUsecase.execute(
      GetRequestCommand.create({
        requestId,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        includeRawTraces: canReadRawTraces(user.scheme),
      })
    );
  }

  @Get('workflow-runs')
  @SensitiveResource(GetWorkflowRunsResponseDtoRedactor)
  @ExternalApiAccessible()
  @OAuthAccessible()
  @ApiCommonResponses()
  @ApiOkResponse({ type: GetWorkflowRunsResponseDto })
  @RequirePermissions(PermissionsEnum.NOTIFICATION_READ)
  @SdkGroupName('Activity.WorkflowRuns')
  @SdkMethodName('list')
  @ApiOperation({
    summary: 'List workflow runs',
    description: 'Retrieve a list of workflow runs with optional filtering and pagination.',
  })
  async getWorkflowRuns(
    @UserSession() user: UserSessionData,
    @Query() query: GetWorkflowRunsRequestDto
  ): Promise<GetWorkflowRunsResponseDto> {
    return this.getWorkflowRunsUsecase.execute(
      GetWorkflowRunsCommand.create({
        ...query,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        contextKeys: query.contextKeys,
      })
    );
  }

  @Get('workflow-runs/:workflowRunId')
  @SensitiveResource(GetWorkflowRunResponseDtoRedactor)
  @ExternalApiAccessible()
  @OAuthAccessible()
  @ApiCommonResponses()
  @ApiResponse(GetWorkflowRunResponseDto)
  @RequirePermissions(PermissionsEnum.NOTIFICATION_READ)
  @SdkGroupName('Activity.WorkflowRuns')
  @SdkMethodName('retrieve')
  @ApiOperation({
    summary: 'Retrieve workflow run',
    description: 'Retrieve detailed information for a specific workflow run by ID.',
  })
  async getWorkflowRun(
    @UserSession() user: UserSessionData,
    @Param('workflowRunId') workflowRunId: string
  ): Promise<GetWorkflowRunResponseDto> {
    return this.getWorkflowRunUsecase.execute(
      GetWorkflowRunCommand.create({
        workflowRunId,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        includeRawTraces: canReadRawTraces(user.scheme),
      })
    );
  }

  /**
   * Dashboard-only. A trigger like /v1/events/trigger: same event quota, request log and kill switch. The API rate limit
   * covers API keys only, so it doesn't apply here.
   */
  @Post('workflow-runs/:workflowRunId/resend')
  @ApiExcludeEndpoint()
  @ResourceCategory(ResourceEnum.EVENTS)
  @LogAnalytics(AnalyticsStrategyEnum.EVENTS)
  @RequirePermissions(PermissionsEnum.EVENT_WRITE)
  async resendWorkflowRun(
    @UserSession() user: UserSessionData,
    @Req() req: RequestWithReqId,
    @Param('workflowRunId') workflowRunId: string
  ): Promise<TriggerEventResponseDto> {
    await checkTriggerKillSwitch(this.featureFlagsService, user);

    return this.resendWorkflowRunUsecase.execute(
      ResendWorkflowRunCommand.create({
        workflowRunId,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        requestId: req._nvRequestId,
      })
    );
  }

  @Get('charts')
  @RequirePermissions(PermissionsEnum.NOTIFICATION_READ)
  @SdkGroupName('Activity.Charts')
  @SdkMethodName('retrieve')
  @ApiOperation({
    summary: 'Retrieve activity charts',
    description: 'Retrieve chart data for activity analytics and metrics visualization.',
  })
  async getCharts(
    @UserSession() user: UserSessionData,
    @Query() query: GetChartsRequestDto
  ): Promise<GetChartsResponseDto> {
    return this.getChartsUsecase.execute(
      GetChartsCommand.create({
        ...query,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
      })
    );
  }
}
