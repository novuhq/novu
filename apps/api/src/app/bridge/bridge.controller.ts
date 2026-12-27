import {
  BadRequestException,
  Body,
  ClassSerializerInterceptor,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  AnalyticsService,
  BridgeUrlRoleGuard,
  ExternalApiAccessible,
  GeneratePreviewResponseDto,
  NoCustomerData,
  PreviewStep,
  PreviewStepCommand,
  RequireApiKeyOutsideDevelopment,
  RequirePermissions,
  SkipPermissionsCheck,
  SubscriberResponseDtoOptional,
  UserSession,
  WorkflowResponseDto,
} from '@novu/application-generic';
import { ControlValuesRepository, EnvironmentRepository, NotificationTemplateRepository } from '@novu/dal';
import { ContextResolved, HealthCheck, HttpHeaderKeysEnum } from '@novu/framework/internal';
import {
  ActionTypeEnum,
  ChannelTypeEnum,
  ControlValuesLevelEnum,
  PermissionsEnum,
  ResourceOriginEnum,
  ResourceTypeEnum,
  StepTypeEnum,
  UserSessionData,
} from '@novu/shared';
import { assertSafeOutboundUrl, SsrfBlockedError } from '@novu/shared/utils/ssrf-url-validation';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { CreateBridgeRequestDto } from './dtos/create-bridge-request.dto';
import { CreateBridgeResponseDto } from './dtos/create-bridge-response.dto';
import { StatelessBridgeRequestDto, StatelessPreviewRequestDto } from './dtos/stateless-bridge-request.dto';
import { ValidateBridgeUrlRequestDto } from './dtos/validate-bridge-url-request.dto';
import { ValidateBridgeUrlResponseDto } from './dtos/validate-bridge-url-response.dto';
import { DiscoverVirtualWorkflows, DiscoverVirtualWorkflowsCommand } from './usecases/discover-virtual-workflows';
import { GetBridgeStatusCommand } from './usecases/get-bridge-status/get-bridge-status.command';
import { GetBridgeStatus } from './usecases/get-bridge-status/get-bridge-status.usecase';
import { StoreControlValuesCommand, StoreControlValuesUseCase } from './usecases/store-control-values';
import { SyncCommand } from './usecases/sync';
import { Sync } from './usecases/sync/sync.usecase';

@Controller('/bridge')
@UseInterceptors(ClassSerializerInterceptor)
@RequireAuthentication()
@ApiExcludeController()
export class BridgeController {
  constructor(
    private syncUsecase: Sync,
    private getBridgeStatus: GetBridgeStatus,
    private environmentRepository: EnvironmentRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private controlValuesRepository: ControlValuesRepository,
    private storeControlValuesUseCase: StoreControlValuesUseCase,
    private previewStep: PreviewStep,
    private discoverVirtualWorkflows: DiscoverVirtualWorkflows,
    private analyticsService: AnalyticsService
  ) {}

  @Get('/status')
  @NoCustomerData('the bridge health status')
  @SkipPermissionsCheck()
  async health(@UserSession() user: UserSessionData) {
    return this.getBridgeStatus.execute(
      GetBridgeStatusCommand.create({
        environmentId: user.environmentId,
      })
    );
  }

  @Post('/preview/:workflowId/:stepId')
  @NoCustomerData('a step preview rendered from the payload the caller sent')
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async preview(
    @Param('workflowId') workflowId: string,
    @Param('stepId') stepId: string,
    @Body() data: ExternalPreviewBody,
    @UserSession() user: UserSessionData
  ) {
    return this.previewStep.execute(
      PreviewStepCommand.create({
        workflowId,
        stepId,
        controls: data.controls ?? {},
        payload: data.payload ?? {},
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        workflowOrigin: ResourceOriginEnum.EXTERNAL,
      })
    );
  }

  @Post('/sync')
  @NoCustomerData('the synced workflow definitions')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  @UseGuards(BridgeUrlRoleGuard)
  async createBridgesByDiscovery(
    @Headers(HttpHeaderKeysEnum.NOVU_ANONYMOUS) anonymousId: string,
    @UserSession() user: UserSessionData,
    @Body() body: CreateBridgeRequestDto,
    @Query('source') source?: string
  ): Promise<CreateBridgeResponseDto> {
    if (anonymousId) {
      this.analyticsService.alias(anonymousId, user._id);
    }

    return this.syncUsecase.execute(
      SyncCommand.create({
        organizationId: user.organizationId,
        userId: user._id,
        environmentId: user.environmentId,
        workflows: body.workflows,
        bridgeUrl: body.bridgeUrl,
        source,
      })
    );
  }

  @Post('/diff')
  @NoCustomerData('stored workflow definitions and the ones the caller sent')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async createDiscoverySoft(
    @Headers(HttpHeaderKeysEnum.NOVU_ANONYMOUS) anonymousId: string,
    @UserSession() user: UserSessionData,
    @Body() body: CreateBridgeRequestDto
  ): Promise<CreateBridgeResponseDto> {
    const environment = await this.environmentRepository.findOne({ _id: user.environmentId });

    if (!environment?.echo?.url) {
      throw new BadRequestException('Bridge URL not found');
    }

    if (anonymousId) {
      this.analyticsService.alias(anonymousId, user._id);
    }

    this.analyticsService.track('Diff Request - [Bridge API]', user._id, {
      _organization: user.organizationId,
      _environment: user.environmentId,
      workflowsCount: body.workflows?.length || 0,
    });

    const templates = await this.notificationTemplateRepository.find({
      _environmentId: user.environmentId,
      type: {
        $in: [ResourceTypeEnum.ECHO, ResourceTypeEnum.BRIDGE],
      },
    });

    const templatesDefinitions = templates?.map((i) => i.rawData);

    return {
      current: {
        workflows: templatesDefinitions,
        bridgeUrl: environment.echo?.url,
      },
      new: body,
    };
  }

  @Get('/controls/:workflowId/:stepId')
  @NoCustomerData('step control values the team wrote')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async getControls(
    @UserSession() user: UserSessionData,
    @Param('workflowId') workflowId: string,
    @Param('stepId') stepId: string
  ) {
    const workflowExist = await this.notificationTemplateRepository.findByTriggerIdentifier(
      user.environmentId,
      workflowId,
      undefined,
      false
    );
    if (!workflowExist) {
      throw new NotFoundException('Workflow not found');
    }
    const step = workflowExist?.steps.find((item) => item.stepId === stepId);

    if (!step || !step._id) {
      throw new NotFoundException('Step not found');
    }

    const result = await this.controlValuesRepository.findOne({
      _environmentId: user.environmentId,
      _organizationId: user.organizationId,
      _workflowId: workflowExist._id,
      _stepId: step._id,
      level: ControlValuesLevelEnum.STEP_CONTROLS,
    });

    return result;
  }

  @Put('/controls/:workflowId/:stepId')
  @NoCustomerData('the saved step control values')
  @RequireApiKeyOutsideDevelopment()
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  async createControls(
    @Param('workflowId') workflowId: string,
    @Param('stepId') stepId: string,
    @UserSession() user: UserSessionData,
    @Body() body: ExternalControlBody
  ) {
    return this.storeControlValuesUseCase.execute(
      StoreControlValuesCommand.create({
        stepId,
        workflowId,
        controlValues: body.variables ?? {},
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
      })
    );
  }

  @Post('/validate')
  @NoCustomerData('whether the bridge url is valid')
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.BRIDGE_WRITE)
  @UseGuards(BridgeUrlRoleGuard)
  async validateBridgeUrl(
    @UserSession() user: UserSessionData,
    @Body() body: ValidateBridgeUrlRequestDto
  ): Promise<ValidateBridgeUrlResponseDto> {
    // Reject SSRF candidates (blocked hostnames, private/link-local IP
    // literals, non-http schemes, embedded credentials) before issuing the
    // outbound health-check. The endpoint is gated by BRIDGE_WRITE, but an
    // authenticated operator can otherwise probe internal hosts via the API
    // process.
    try {
      assertSafeOutboundUrl(body.bridgeUrl);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        return { isValid: false, error: err.message };
      }
      throw err;
    }

    try {
      const result = await this.getBridgeStatus.execute(
        GetBridgeStatusCommand.create({
          environmentId: user.environmentId,
          statelessBridgeUrl: body.bridgeUrl,
          // User-supplied bridgeUrl: always enforce DNS-pinned SSRF guard at
          // connect time so IP-literal private addresses cannot reach internal
          // hosts. Self-hosted internal bridges must be allow-listed via
          // NOVU_SAFE_OUTBOUND_ALLOW.
          enforceSsrfProtection: true,
        })
      );

      return { isValid: result.status === 'ok' };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Bridge validation failed';

      return { isValid: false, error: message };
    }
  }

  /*
   * Stateless endpoints backing the dashboard's "Local" environment mode:
   * the bridge is the developer's local app exposed through a dev tunnel, and
   * the tunnel URL lives only in the caller's browser — nothing is persisted.
   * All requests to the bridge are signed with the selected environment's
   * secret key, so a signature rejection (BRIDGE_AUTHENTICATION_FAILED)
   * proves the local app belongs to a different environment; these errors
   * propagate untouched for the dashboard to branch on.
   *
   * Gated by BRIDGE_WRITE (matching POST /bridge/validate): these endpoints
   * make Novu sign a request to a caller-supplied bridgeUrl with the
   * environment's secret key, so a lower permission would hand read-only
   * members a signing oracle for any URL they control. In Production even
   * BRIDGE_WRITE isn't enough: `BridgeUrlRoleGuard` lets only Owners and
   * Admins through. Local mode only uses Development.
   */

  @Post('/stateless/status')
  @NoCustomerData('the local bridge health status')
  @RequirePermissions(PermissionsEnum.BRIDGE_WRITE)
  @UseGuards(BridgeUrlRoleGuard)
  async statelessStatus(
    @UserSession() user: UserSessionData,
    @Body() body: StatelessBridgeRequestDto
  ): Promise<HealthCheck> {
    this.assertSafeStatelessBridgeUrl(body.bridgeUrl);

    return this.getBridgeStatus.execute(
      GetBridgeStatusCommand.create({
        environmentId: user.environmentId,
        statelessBridgeUrl: body.bridgeUrl,
        enforceSsrfProtection: true,
      })
    );
  }

  @Post('/stateless/discover')
  @NoCustomerData('workflow definitions discovered on the local bridge')
  @RequirePermissions(PermissionsEnum.BRIDGE_WRITE)
  @UseGuards(BridgeUrlRoleGuard)
  async statelessDiscover(
    @UserSession() user: UserSessionData,
    @Body() body: StatelessBridgeRequestDto
  ): Promise<{ workflows: WorkflowResponseDto[] }> {
    this.assertSafeStatelessBridgeUrl(body.bridgeUrl);

    return this.discoverVirtualWorkflows.execute(
      DiscoverVirtualWorkflowsCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        bridgeUrl: body.bridgeUrl,
      })
    );
  }

  @Post('/stateless/preview/:workflowId/:stepId')
  @NoCustomerData('a step preview rendered from the payload the caller sent')
  @RequirePermissions(PermissionsEnum.BRIDGE_WRITE)
  @UseGuards(BridgeUrlRoleGuard)
  async statelessPreview(
    @Param('workflowId') workflowId: string,
    @Param('stepId') stepId: string,
    @UserSession() user: UserSessionData,
    @Body() body: StatelessPreviewRequestDto
  ): Promise<GeneratePreviewResponseDto> {
    this.assertSafeStatelessBridgeUrl(body.bridgeUrl);

    const previewPayload = readPreviewPayload(body.previewPayload);

    const output = await this.previewStep.execute(
      PreviewStepCommand.create({
        workflowId,
        stepId,
        controls: body.controlValues ?? {},
        payload: previewPayload.payload ?? {},
        subscriber: previewPayload.subscriber,
        actor: previewPayload.actor,
        context: previewPayload.context,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        workflowOrigin: ResourceOriginEnum.EXTERNAL,
        statelessBridgeUrl: body.bridgeUrl,
        enforceSsrfProtection: true,
      })
    );

    return {
      result: {
        preview: isPlainRecord(output.outputs) ? output.outputs : {},
        type: previewResultType(body.stepType),
      },
      previewPayloadExample: previewPayload,
    };
  }

  // Reject SSRF candidates (blocked hostnames, private/link-local IP literals,
  // non-http schemes, embedded credentials) before issuing any outbound
  // request; the connect-time DNS-pinned guard is always enforced on the
  // request itself.
  private assertSafeStatelessBridgeUrl(bridgeUrl: string): void {
    try {
      assertSafeOutboundUrl(bridgeUrl);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw new BadRequestException(`bridgeUrl: ${err.message}`);
      }
      throw err;
    }
  }
}

type ExternalPreviewBody = {
  controls?: Record<string, unknown>;
  payload?: Record<string, unknown>;
};

type ExternalControlBody = {
  variables?: Record<string, unknown>;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSubscriber(value: unknown): value is SubscriberResponseDtoOptional {
  return isPlainRecord(value);
}

function isContextResolved(value: unknown): value is ContextResolved {
  if (!isPlainRecord(value)) {
    return false;
  }

  return Object.values(value).every((entry) => {
    if (!isPlainRecord(entry)) {
      return false;
    }

    return typeof entry.id === 'string' && isPlainRecord(entry.data);
  });
}

function readPreviewPayload(raw: Record<string, unknown> | undefined): {
  payload?: Record<string, unknown>;
  subscriber?: SubscriberResponseDtoOptional;
  actor?: SubscriberResponseDtoOptional;
  context?: ContextResolved;
} {
  if (!raw) {
    return {};
  }

  const payload = isPlainRecord(raw.payload) ? raw.payload : undefined;
  const subscriber = isSubscriber(raw.subscriber) ? raw.subscriber : undefined;
  const actor = isSubscriber(raw.actor) ? raw.actor : undefined;
  const context = isContextResolved(raw.context) ? raw.context : undefined;

  return {
    ...(payload ? { payload } : {}),
    ...(subscriber ? { subscriber } : {}),
    ...(actor ? { actor } : {}),
    ...(context ? { context } : {}),
  };
}

function previewResultType(stepType: StepTypeEnum): GeneratePreviewResponseDto['result']['type'] {
  switch (stepType) {
    case StepTypeEnum.IN_APP:
      return ChannelTypeEnum.IN_APP;
    case StepTypeEnum.EMAIL:
      return ChannelTypeEnum.EMAIL;
    case StepTypeEnum.SMS:
      return ChannelTypeEnum.SMS;
    case StepTypeEnum.CHAT:
      return ChannelTypeEnum.CHAT;
    case StepTypeEnum.PUSH:
      return ChannelTypeEnum.PUSH;
    case StepTypeEnum.TOOL:
      return ChannelTypeEnum.TOOL;
    case StepTypeEnum.DELAY:
      return ActionTypeEnum.DELAY;
    case StepTypeEnum.DIGEST:
      return ActionTypeEnum.DIGEST;
    case StepTypeEnum.THROTTLE:
      return ActionTypeEnum.THROTTLE;
    case StepTypeEnum.CUSTOM:
      return ActionTypeEnum.CUSTOM;
    case StepTypeEnum.HTTP_REQUEST:
      return ActionTypeEnum.HTTP_REQUEST;
    case StepTypeEnum.TRIGGER:
      return ActionTypeEnum.TRIGGER;
    default: {
      const unsupported: never = stepType;

      throw new BadRequestException(`Step type "${String(unsupported)}" cannot be previewed.`);
    }
  }
}
