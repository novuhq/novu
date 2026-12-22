import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoCustomerData } from '@novu/application-generic';
import { UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ExternalApiAccessible } from '../auth/framework/external-api.decorator';
import { RootEnvironmentGuard } from '../auth/framework/root-environment-guard.service';
import { DataBooleanDto } from '../shared/dtos/data-wrapper-dto';
import { ApiCommonResponses, ApiOkResponse, ApiResponse } from '../shared/framework/response.decorator';
import { UserSession } from '../shared/framework/user.decorator';
import {
  CreateWorkflowOverrideRequestDto,
  CreateWorkflowOverrideResponseDto,
  GetWorkflowOverrideResponseDto,
  GetWorkflowOverridesRequestDto,
  GetWorkflowOverridesResponseDto,
  UpdateWorkflowOverrideRequestDto,
  UpdateWorkflowOverrideResponseDto,
} from './dtos';
import { CreateWorkflowOverrideCommand } from './usecases/create-workflow-override/create-workflow-override.command';
import { CreateWorkflowOverride } from './usecases/create-workflow-override/create-workflow-override.usecase';
import { DeleteWorkflowOverrideCommand } from './usecases/delete-workflow-override/delete-workflow-override.command';
import { DeleteWorkflowOverride } from './usecases/delete-workflow-override/delete-workflow-override.usecase';
import { GetWorkflowOverrideCommand } from './usecases/get-workflow-override/get-workflow-override.command';
import { GetWorkflowOverride } from './usecases/get-workflow-override/get-workflow-override.usecase';
import { GetWorkflowOverrideByIdCommand } from './usecases/get-workflow-override-by-id/get-workflow-override-by-id.command';
import { GetWorkflowOverrideById } from './usecases/get-workflow-override-by-id/get-workflow-override-by-id.usecase';
import { GetWorkflowOverridesCommand } from './usecases/get-workflow-overrides/get-workflow-overrides.command';
import { GetWorkflowOverrides } from './usecases/get-workflow-overrides/get-workflow-overrides.usecase';
import { UpdateWorkflowOverrideCommand } from './usecases/update-workflow-override/update-workflow-override.command';
import { UpdateWorkflowOverride } from './usecases/update-workflow-override/update-workflow-override.usecase';
import { UpdateWorkflowOverrideByIdCommand } from './usecases/update-workflow-override-by-id/update-workflow-override-by-id.command';
import { UpdateWorkflowOverrideById } from './usecases/update-workflow-override-by-id/update-workflow-override-by-id.usecase';

@ApiCommonResponses()
@Controller('/workflow-overrides')
@UseInterceptors(ClassSerializerInterceptor)
@RequireAuthentication()
@ApiTags('Workflows-Overrides')
@ApiExcludeController()
export class WorkflowOverridesController {
  constructor(
    private createWorkflowOverrideUsecase: CreateWorkflowOverride,
    private updateWorkflowOverrideUsecase: UpdateWorkflowOverride,
    private updateWorkflowOverrideByIdUsecase: UpdateWorkflowOverrideById,
    private getWorkflowOverrideUsecase: GetWorkflowOverride,
    private getWorkflowOverrideByIdUsecase: GetWorkflowOverrideById,
    private deleteWorkflowOverrideUsecase: DeleteWorkflowOverride,
    private getWorkflowOverridesUsecase: GetWorkflowOverrides
  ) {}

  @Post('/')
  @NoCustomerData('the created tenant workflow override settings')
  @UseGuards(RootEnvironmentGuard)
  @ApiResponse(CreateWorkflowOverrideResponseDto)
  @ApiOperation({
    summary: 'Create workflow override',
  })
  @ExternalApiAccessible()
  create(
    @UserSession() user: UserSessionData,
    @Body() body: CreateWorkflowOverrideRequestDto
  ): Promise<CreateWorkflowOverrideResponseDto> {
    return this.createWorkflowOverrideUsecase.execute(
      CreateWorkflowOverrideCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        active: body.active,
        preferenceSettings: body.preferenceSettings,
        _tenantId: body.tenantId,
        _workflowId: body.workflowId,
      })
    );
  }

  @Put('/:overrideId')
  @NoCustomerData('the updated tenant workflow override settings')
  @UseGuards(RootEnvironmentGuard)
  @ApiResponse(UpdateWorkflowOverrideResponseDto)
  @ApiOperation({
    summary: 'Update workflow override by id',
  })
  @ExternalApiAccessible()
  updateWorkflowOverrideById(
    @UserSession() user: UserSessionData,
    @Body() body: UpdateWorkflowOverrideRequestDto,
    @Param('overrideId') overrideId: string
  ): Promise<UpdateWorkflowOverrideResponseDto> {
    return this.updateWorkflowOverrideByIdUsecase.execute(
      UpdateWorkflowOverrideByIdCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        active: body.active,
        preferenceSettings: body.preferenceSettings,
        overrideId,
      })
    );
  }

  @Put('/workflows/:workflowId/tenants/:tenantId')
  @NoCustomerData('the updated tenant workflow override settings')
  @UseGuards(RootEnvironmentGuard)
  @ApiResponse(UpdateWorkflowOverrideResponseDto)
  @ApiOperation({
    summary: 'Update workflow override',
  })
  @ExternalApiAccessible()
  updateWorkflowOverride(
    @UserSession() user: UserSessionData,
    @Body() body: UpdateWorkflowOverrideRequestDto,
    @Param('workflowId') workflowId: string,
    @Param('tenantId') tenantId: string
  ): Promise<UpdateWorkflowOverrideResponseDto> {
    return this.updateWorkflowOverrideUsecase.execute(
      UpdateWorkflowOverrideCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        active: body.active,
        preferenceSettings: body.preferenceSettings,
        _tenantId: tenantId,
        _workflowId: workflowId,
      })
    );
  }

  @Get('/:overrideId')
  @NoCustomerData('tenant workflow override settings')
  @UseGuards(RootEnvironmentGuard)
  @ApiResponse(GetWorkflowOverrideResponseDto)
  @ApiOperation({
    summary: 'Get workflow override by id',
  })
  @ExternalApiAccessible()
  getWorkflowOverrideById(
    @UserSession() user: UserSessionData,
    @Param('overrideId') overrideId: string
  ): Promise<GetWorkflowOverrideResponseDto> {
    return this.getWorkflowOverrideByIdUsecase.execute(
      GetWorkflowOverrideByIdCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        overrideId,
      })
    );
  }

  @Get('/workflows/:workflowId/tenants/:tenantId')
  @NoCustomerData('tenant workflow override settings')
  @UseGuards(RootEnvironmentGuard)
  @ApiResponse(GetWorkflowOverrideResponseDto)
  @ApiOperation({
    summary: 'Get workflow override',
  })
  @ExternalApiAccessible()
  getWorkflowOverride(
    @UserSession() user: UserSessionData,
    @Param('workflowId') workflowId: string,
    @Param('tenantId') tenantId: string
  ): Promise<GetWorkflowOverrideResponseDto> {
    return this.getWorkflowOverrideUsecase.execute(
      GetWorkflowOverrideCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        _tenantId: tenantId,
        _workflowId: workflowId,
      })
    );
  }

  @Delete('/:overrideId')
  @NoCustomerData('whether the override was deleted')
  @UseGuards(RootEnvironmentGuard)
  @ApiOkResponse({
    type: DataBooleanDto,
  })
  @ApiOperation({
    summary: 'Delete workflow override',
  })
  @ExternalApiAccessible()
  deleteWorkflowOverride(
    @UserSession() user: UserSessionData,
    @Param('overrideId') overrideId: string
  ): Promise<boolean> {
    return this.deleteWorkflowOverrideUsecase.execute(
      DeleteWorkflowOverrideCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        _id: overrideId,
      })
    );
  }

  @Get('/')
  @NoCustomerData('tenant workflow override settings')
  @UseGuards(RootEnvironmentGuard)
  @ApiResponse(GetWorkflowOverridesResponseDto)
  @ApiOperation({
    summary: 'Get workflow overrides',
  })
  @ExternalApiAccessible()
  getWorkflowOverrides(
    @UserSession() user: UserSessionData,
    @Query() query: GetWorkflowOverridesRequestDto
  ): Promise<GetWorkflowOverridesResponseDto> {
    return this.getWorkflowOverridesUsecase.execute(
      GetWorkflowOverridesCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        userId: user._id,
        page: query.page,
        limit: query.limit,
      })
    );
  }
}
