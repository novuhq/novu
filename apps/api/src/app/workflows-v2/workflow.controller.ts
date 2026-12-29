import { ClassSerializerInterceptor, ForbiddenException, HttpStatus, Patch } from '@nestjs/common';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseInterceptors,
} from '@nestjs/common/decorators';
import { ApiBody, ApiExcludeEndpoint, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  BuildStepDataCommand,
  BuildStepDataUsecase,
  ExternalApiAccessible,
  GeneratePreviewRequestDto,
  GeneratePreviewResponseDto,
  GetWorkflowCommand,
  GetWorkflowUseCase,
  NoCustomerData,
  OAuthAccessible,
  ParseSlugEnvironmentIdPipe,
  ParseSlugIdPipe,
  PreviewCommand,
  PreviewUsecase,
  ProductionRoleService,
  RequireApiKeyOutsideDevelopment,
  RequirePermissions,
  ResourceValidatorService,
  StepResponseDto,
  UpsertStepDataCommand,
  UpsertWorkflowCommand,
  UserSession,
  WorkflowResponseDto,
} from '@novu/application-generic';
import {
  ApiAuthSchemeEnum,
  ApiRateLimitCategoryEnum,
  DirectionEnum,
  PermissionsEnum,
  ResourceOriginEnum,
  UserSessionData,
} from '@novu/shared';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ThrottlerCategory } from '../rate-limiting/guards/throttler.decorator';
import { ApiCommonResponses, ApiResponse } from '../shared/framework/response.decorator';
import { SdkGroupName, SdkMethodName } from '../shared/framework/swagger/sdk.decorators';
import { assertEnvironmentScopedAccess, isInternalAuthScheme } from '../shared/utils/auth.utils';
import { DeleteWorkflowCommand } from '../workflows-v1/usecases/delete-workflow/delete-workflow.command';
import { DeleteWorkflowUseCase } from '../workflows-v1/usecases/delete-workflow/delete-workflow.usecase';
import {
  CreateWorkflowDto,
  DuplicateWorkflowDto,
  GetListQueryParamsDto,
  ListWorkflowResponse,
  PatchWorkflowDto,
  StepUpsertDto,
  SyncWorkflowDto,
  TestHttpEndpointRequestDto,
  TestHttpEndpointResponseDto,
  UpdateWorkflowDto,
  WorkflowLimitUsageResponseDto,
  WorkflowTestDataResponseDto,
} from './dtos';
import {
  BuildWorkflowTestDataUseCase,
  DuplicateWorkflowCommand,
  DuplicateWorkflowUseCase,
  ListWorkflowsCommand,
  ListWorkflowsUseCase,
  SyncToEnvironmentCommand,
  SyncToEnvironmentUseCase,
  TestHttpEndpointCommand,
  TestHttpEndpointUsecase,
  UpsertWorkflow,
  WorkflowTestDataCommand,
} from './usecases';
import { PatchWorkflowCommand, PatchWorkflowUsecase } from './usecases/patch-workflow';

@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@ApiCommonResponses()
@Controller({ path: `/workflows`, version: '2' })
@UseInterceptors(ClassSerializerInterceptor)
@RequireAuthentication()
@ApiTags('Workflows')
export class WorkflowController {
  constructor(
    private upsertWorkflow: UpsertWorkflow,
    private getWorkflowUseCase: GetWorkflowUseCase,
    private listWorkflowsUseCase: ListWorkflowsUseCase,
    private deleteWorkflowUsecase: DeleteWorkflowUseCase,
    private syncToEnvironmentUseCase: SyncToEnvironmentUseCase,
    private previewUsecase: PreviewUsecase,
    private buildWorkflowTestDataUseCase: BuildWorkflowTestDataUseCase,
    private buildStepDataUsecase: BuildStepDataUsecase,
    private patchWorkflowUsecase: PatchWorkflowUsecase,
    private duplicateWorkflowUseCase: DuplicateWorkflowUseCase,
    private testHttpEndpointUsecase: TestHttpEndpointUsecase,
    private resourceValidatorService: ResourceValidatorService,
    private productionRole: ProductionRoleService
  ) {}

  @Post('')
  @NoCustomerData('the created workflow definition')
  @RequireApiKeyOutsideDevelopment()
  @OAuthAccessible()
  @ApiOperation({
    summary: 'Create a workflow',
    description: 'Creates a new workflow in the Novu Cloud environment',
  })
  @ExternalApiAccessible()
  @ApiBody({ type: CreateWorkflowDto, description: 'Workflow creation details' })
  @ApiResponse(WorkflowResponseDto, 201)
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  async create(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Body() createWorkflowDto: CreateWorkflowDto
  ): Promise<WorkflowResponseDto> {
    const upsertSteps = this.normalizeSteps(createWorkflowDto.steps);

    return this.upsertWorkflow.execute(
      UpsertWorkflowCommand.create({
        preserveWorkflowId: true,
        workflowDto: {
          ...createWorkflowDto,
          steps: upsertSteps,
          origin: ResourceOriginEnum.NOVU_CLOUD,
        },
        user,
      })
    );
  }

  @Put(':workflowId/sync')
  @NoCustomerData('the synced workflow definition')
  @ExternalApiAccessible()
  @ApiOperation({
    summary: 'Sync a workflow',
    description: 'Synchronizes a workflow to the target environment',
  })
  @ApiBody({ type: SyncWorkflowDto, description: 'Sync workflow details' })
  @ApiResponse(WorkflowResponseDto)
  @SdkMethodName('sync')
  // Writes into another environment, like publishing one, so it also needs ENVIRONMENT_WRITE.
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE, PermissionsEnum.ENVIRONMENT_WRITE)
  async sync(
    @UserSession() user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string,
    @Body() syncWorkflowDto: SyncWorkflowDto
  ): Promise<WorkflowResponseDto> {
    return this.syncToEnvironmentUseCase.execute(
      SyncToEnvironmentCommand.create({
        user,
        workflowIdOrInternalId,
        targetEnvironmentId: syncWorkflowDto.targetEnvironmentId,
      })
    );
  }

  @Put(':workflowId')
  @NoCustomerData('the updated workflow definition')
  @RequireApiKeyOutsideDevelopment()
  @OAuthAccessible()
  @ExternalApiAccessible()
  @ApiOperation({
    summary: 'Update a workflow',
    description: 'Updates the details of an existing workflow, here **workflowId** is the identifier of the workflow',
  })
  @ApiBody({ type: UpdateWorkflowDto, description: 'Workflow update details' })
  @ApiResponse(WorkflowResponseDto)
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  async update(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string,
    @Body() updateWorkflowDto: UpdateWorkflowDto
  ): Promise<WorkflowResponseDto> {
    const upsertSteps = this.normalizeSteps(updateWorkflowDto.steps);

    return await this.upsertWorkflow.execute(
      UpsertWorkflowCommand.create({
        workflowDto: {
          ...updateWorkflowDto,
          steps: upsertSteps,
        },
        user,
        workflowIdOrInternalId,
      })
    );
  }

  private normalizeSteps(steps: StepUpsertDto[]): UpsertStepDataCommand[] {
    return steps.map((step: StepUpsertDto) => ({
      ...step,
      controlValues: (step.controlValues as Record<string, unknown> | null | undefined) ?? null,
      providerOverrides:
        'providerOverrides' in step
          ? ((step as { providerOverrides?: Record<string, Record<string, unknown>> | null }).providerOverrides ?? null)
          : undefined,
      integrationOverrides: 'integrationOverrides' in step ? (step.integrationOverrides ?? null) : undefined,
    }));
  }

  @Get('/usage/limit')
  @NoCustomerData('workflow counts against the plan limit')
  @ApiExcludeEndpoint()
  @ApiOperation({
    summary: 'Get workflow limit usage',
    description:
      'Returns how many workflows the environment has against its workflow limit, so the dashboard can tell before ' +
      'a create or duplicate whether it would be rejected.',
  })
  @ApiResponse(WorkflowLimitUsageResponseDto)
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async getWorkflowLimitUsage(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData
  ): Promise<WorkflowLimitUsageResponseDto> {
    return this.resourceValidatorService.getWorkflowLimitUsage(user.environmentId);
  }

  @Get(':workflowId')
  @NoCustomerData('a workflow definition the team wrote')
  @ExternalApiAccessible()
  @OAuthAccessible()
  @ApiOperation({
    summary: 'Retrieve a workflow',
    description: 'Fetches details of a specific workflow by its unique identifier **workflowId**',
  })
  @ApiResponse(WorkflowResponseDto)
  @ApiQuery({
    name: 'environmentId',
    type: String,
    required: false,
  })
  @SdkMethodName('get')
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async getWorkflow(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string,
    @Query('environmentId') environmentId?: string
  ): Promise<WorkflowResponseDto> {
    assertEnvironmentScopedAccess(user.scheme, user.environmentId, environmentId);

    return this.getWorkflowUseCase.execute(
      GetWorkflowCommand.create({
        workflowIdOrInternalId,
        user,
        environmentId,
        // Interactive reads (dashboard Bearer, Copilot Internal, MCP OAuth) must reflect the latest write.
        skipPreferencesCache:
          user.scheme === ApiAuthSchemeEnum.BEARER ||
          user.scheme === ApiAuthSchemeEnum.OAUTH2 ||
          isInternalAuthScheme(user.scheme),
      })
    );
  }

  @Delete(':workflowId')
  @NoCustomerData('no body')
  @RequireApiKeyOutsideDevelopment()
  @OAuthAccessible()
  @ExternalApiAccessible()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a workflow',
    description: 'Removes a specific workflow by its unique identifier **workflowId**',
  })
  @SdkMethodName('delete')
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  async removeWorkflow(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string
  ) {
    await this.deleteWorkflowUsecase.execute(
      DeleteWorkflowCommand.create({
        workflowIdOrInternalId,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
      })
    );
  }

  @Get('')
  @NoCustomerData('workflow definitions the team wrote')
  @OAuthAccessible()
  @ExternalApiAccessible()
  @ApiOperation({
    summary: 'List all workflows',
    description: 'Retrieves a list of workflows with optional filtering and pagination',
  })
  @ApiResponse(ListWorkflowResponse)
  @SdkMethodName('list')
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async searchWorkflows(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Query() query: GetListQueryParamsDto
  ): Promise<ListWorkflowResponse> {
    return this.listWorkflowsUseCase.execute(
      ListWorkflowsCommand.create({
        offset: query.offset ?? 0,
        limit: query.limit ?? 50,
        orderDirection: query.orderDirection ?? DirectionEnum.DESC,
        orderBy: query.orderBy ?? 'createdAt',
        searchQuery: query.query,
        tags: query.tags,
        status: query.status,
        user,
      })
    );
  }

  @Post(':workflowId/duplicate')
  @NoCustomerData('the duplicated workflow definition')
  @RequireApiKeyOutsideDevelopment()
  @ApiOperation({
    summary: 'Duplicate a workflow',
    description:
      'Duplicates a workflow by its unique identifier **workflowId**. This will create a new workflow with the same steps and settings.',
  })
  @ApiBody({ type: DuplicateWorkflowDto })
  @ApiResponse(WorkflowResponseDto, 201)
  @SdkMethodName('duplicate')
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  async duplicateWorkflow(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string,
    @Body() duplicateWorkflowDto: DuplicateWorkflowDto
  ): Promise<WorkflowResponseDto> {
    return this.duplicateWorkflowUseCase.execute(
      DuplicateWorkflowCommand.create({
        user,
        workflowIdOrInternalId,
        overrides: duplicateWorkflowDto,
      })
    );
  }

  @Post('/:workflowId/step/:stepId/preview')
  @NoCustomerData('a step preview rendered from the payload the caller sent or example data')
  @ExternalApiAccessible()
  @ApiOperation({
    summary: 'Generate a step preview',
    description: 'Generates a preview for a specific workflow step by its unique identifier **stepId**',
  })
  @ApiBody({ type: GeneratePreviewRequestDto, description: 'Preview generation details' })
  @ApiResponse(GeneratePreviewResponseDto, 201)
  @SdkGroupName('Workflows.Steps')
  @SdkMethodName('generatePreview')
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async generatePreview(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string,
    @Param('stepId', ParseSlugIdPipe) stepIdOrInternalId: string,
    @Body() generatePreviewRequestDto: GeneratePreviewRequestDto
  ): Promise<GeneratePreviewResponseDto> {
    const { novuSignature, ...preview } = await this.previewUsecase.execute(
      PreviewCommand.create({
        user,
        workflowIdOrInternalId,
        stepIdOrInternalId,
        generatePreviewRequestDto,
      })
    );

    // The caller chose the signed body, and the customer's bridge would trust it as a request from Novu.
    if (!novuSignature || (await this.productionRole.isRestricted(user))) {
      return preview;
    }

    return { ...preview, novuSignature };
  }

  @Post('/steps/test-http-request')
  @NoCustomerData('the team endpoint’s response to a test request built from the payload the caller sent')
  @ApiOperation({
    summary: 'Test HTTP request step',
    description:
      'Executes the configured HTTP request for a step, resolving template variables using the provided preview payload',
  })
  @ApiBody({
    type: TestHttpEndpointRequestDto,
    description: 'Control values and preview payload for variable resolution',
  })
  @ApiResponse(TestHttpEndpointResponseDto, 201)
  @ApiExcludeEndpoint()
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  async testHttpEndpoint(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Body() body: TestHttpEndpointRequestDto
  ): Promise<TestHttpEndpointResponseDto> {
    // Novu signs whatever body the caller sends, for any URL, and returns the signature.
    if (await this.productionRole.isRestricted(user)) {
      throw new ForbiddenException('Only Owners and Admins can test an HTTP request in Production.');
    }

    return this.testHttpEndpointUsecase.execute(
      TestHttpEndpointCommand.create({
        user,
        controlValues: body.controlValues,
        previewPayload: body.previewPayload,
      })
    );
  }

  @Get('/:workflowId/steps/:stepId')
  @NoCustomerData('a step definition the team wrote')
  @ApiOperation({
    summary: 'Retrieve workflow step',
    description: 'Retrieves data for a specific step in a workflow',
  })
  @ApiResponse(StepResponseDto)
  @ExternalApiAccessible()
  @SdkGroupName('Workflows.Steps')
  @SdkMethodName('retrieve')
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async getWorkflowStepData(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string,
    @Param('stepId', ParseSlugIdPipe) stepIdOrInternalId: string
  ): Promise<StepResponseDto> {
    return await this.buildStepDataUsecase.execute(
      BuildStepDataCommand.create({ user, workflowIdOrInternalId, stepIdOrInternalId })
    );
  }

  @Patch('/:workflowId')
  @NoCustomerData('the updated workflow definition')
  @RequireApiKeyOutsideDevelopment({ exceptFields: ['active'] })
  @ExternalApiAccessible()
  @ApiOperation({
    summary: 'Update a workflow',
    description: 'Partially updates a workflow by its unique identifier **workflowId**',
  })
  @ApiBody({ type: PatchWorkflowDto, description: 'Workflow patch details' })
  @ApiResponse(WorkflowResponseDto)
  @SdkMethodName('patch')
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  async patchWorkflow(
    @UserSession(ParseSlugEnvironmentIdPipe) user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string,
    @Body() patchWorkflowDto: PatchWorkflowDto
  ): Promise<WorkflowResponseDto> {
    return await this.patchWorkflowUsecase.execute(
      // The body keeps unknown fields, so it goes first: it must not replace the authenticated user or the workflow ID.
      PatchWorkflowCommand.create({ ...patchWorkflowDto, user, workflowIdOrInternalId })
    );
  }

  @Get('/:workflowId/test-data')
  @NoCustomerData('a mock test payload and the caller’s own recipient defaults')
  @ApiOperation({
    summary: 'Retrieve workflow test data',
    description: 'Retrieves test data for a specific workflow by its unique identifier **workflowId**',
  })
  @ApiResponse(WorkflowTestDataResponseDto)
  @SdkMethodName('getTestData')
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  @ApiExcludeEndpoint()
  async getWorkflowTestData(
    @UserSession() user: UserSessionData,
    @Param('workflowId', ParseSlugIdPipe) workflowIdOrInternalId: string
  ): Promise<WorkflowTestDataResponseDto> {
    return this.buildWorkflowTestDataUseCase.execute(
      WorkflowTestDataCommand.create({
        workflowIdOrInternalId,
        user,
      })
    );
  }
}
