import { Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Post } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import {
  ExternalApiAccessible,
  FeatureFlagsService,
  NoCustomerData,
  RequirePermissions,
  SensitiveResource,
} from '@novu/application-generic';
import {
  AgentSetupStepEnum,
  ApiRateLimitCategoryEnum,
  FeatureFlagsKeysEnum,
  PermissionsEnum,
  UserSessionData,
} from '@novu/shared';
import { env } from '../../config/env';

import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { ThrottlerCategory } from '../rate-limiting/guards';
import { ApiCommonResponses, ApiResponse } from '../shared/framework/response.decorator';
import { UserSession } from '../shared/framework/user.decorator';
import { AgentSetupProgressResponseDto, ReportAgentSetupStepRequestDto } from './dtos/agent-setup-progress.dto';
import { AgentSetupProgressResponseDtoRedactor } from './dtos/agent-setup-progress.dto.redactor';
import { ChooseSetupPathRequestDto } from './dtos/choose-setup-path.dto';
import { NextStepSignalsResponseDto } from './dtos/next-step-signals.dto';
import { AgentSetupFunnelService } from './services/agent-setup-funnel.service';
import { GetAgentSetupProgressCommand } from './usecases/get-agent-setup-progress/get-agent-setup-progress.command';
import { GetAgentSetupProgress } from './usecases/get-agent-setup-progress/get-agent-setup-progress.usecase';
import { GetNextStepSignalsCommand } from './usecases/get-next-step-signals/get-next-step-signals.command';
import { GetNextStepSignals } from './usecases/get-next-step-signals/get-next-step-signals.usecase';
import { ReportAgentSetupStepCommand } from './usecases/report-agent-setup-step/report-agent-setup-step.command';
import { ReportAgentSetupStep } from './usecases/report-agent-setup-step/report-agent-setup-step.usecase';

/**
 * The progress of the agent setup (onboarding 3.0). The coding agent's CLI reports steps with the environment's
 * secret key, and the dashboard reads the same progress with the user's session. Both sides get the environment and
 * the organization from their own credentials, never from the request.
 */
@ThrottlerCategory(ApiRateLimitCategoryEnum.CONFIGURATION)
@ApiCommonResponses()
@Controller('/agent-setup/progress')
@ApiTags('Agent Setup')
@ApiExcludeController()
@RequireAuthentication()
export class AgentSetupController {
  constructor(
    private readonly getAgentSetupProgress: GetAgentSetupProgress,
    private readonly reportAgentSetupStep: ReportAgentSetupStep,
    private readonly getNextStepSignals: GetNextStepSignals,
    private readonly funnel: AgentSetupFunnelService,
    private readonly featureFlagsService: FeatureFlagsService
  ) {}

  @Get()
  @SensitiveResource(AgentSetupProgressResponseDtoRedactor)
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  @ApiResponse(AgentSetupProgressResponseDto, 200)
  async getProgress(@UserSession() user: UserSessionData): Promise<AgentSetupProgressResponseDto> {
    await this.assertEnabled(user);

    const progress = await this.getAgentSetupProgress.execute(
      GetAgentSetupProgressCommand.create({ organizationId: user.organizationId, environmentId: user.environmentId })
    );
    await this.funnel.progressRead(actorOf(user), progress);

    return progress;
  }

  /** The dashboard says how the user started the setup, so the funnel events can carry it. */
  @Post('/path')
  @NoCustomerData('nothing: it saves how the user started the setup')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  async choosePath(@UserSession() user: UserSessionData, @Body() body: ChooseSetupPathRequestDto): Promise<void> {
    await this.assertEnabled(user);

    await this.funnel.choosePath(actorOf(user), { path: body.path, codingAgent: body.codingAgent });
  }

  /** For the Get started screen, which the setup ends on: the steps after the first notification. */
  @Get('/next-steps')
  @NoCustomerData('whether a trigger was made with the secret key, as a boolean')
  @RequirePermissions(PermissionsEnum.WORKFLOW_READ)
  @ApiResponse(NextStepSignalsResponseDto, 200)
  async getNextSteps(@UserSession() user: UserSessionData): Promise<NextStepSignalsResponseDto> {
    await this.assertEnabled(user);

    return this.getNextStepSignals.execute(
      GetNextStepSignalsCommand.create({ organizationId: user.organizationId, environmentId: user.environmentId })
    );
  }

  @Post()
  @SensitiveResource(AgentSetupProgressResponseDtoRedactor)
  @HttpCode(HttpStatus.OK)
  @ExternalApiAccessible()
  @RequirePermissions(PermissionsEnum.WORKFLOW_WRITE)
  @ApiResponse(AgentSetupProgressResponseDto, 200)
  async reportStep(
    @UserSession() user: UserSessionData,
    @Body() body: ReportAgentSetupStepRequestDto
  ): Promise<AgentSetupProgressResponseDto> {
    await this.assertEnabled(user);

    const progress = await this.reportAgentSetupStep.execute(
      ReportAgentSetupStepCommand.create({
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        step: body.step,
        note: body.note,
      })
    );

    if (body.step === AgentSetupStepEnum.SIGNED_IN) {
      await this.funnel.agentSignedIn(actorOf(user));
    }
    await this.funnel.progressRead(actorOf(user), progress);

    return progress;
  }

  /**
   * The agent setup is Cloud only, and its flag is off by default. An installation without it answers as if the route
   * did not exist. Self-hosted is refused before the flag is read, because there an environment variable can set it.
   */
  private async assertEnabled(user: UserSessionData): Promise<void> {
    if (env.IS_SELF_HOSTED) {
      throw new NotFoundException('Feature not enabled');
    }

    const isEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_AGENT_SETUP_ONBOARDING_ENABLED,
      defaultValue: false,
      organization: { _id: user.organizationId },
    });

    if (!isEnabled) {
      throw new NotFoundException('Feature not enabled');
    }
  }
}

function actorOf(user: UserSessionData): { organizationId: string; userId?: string } {
  return { organizationId: user.organizationId, userId: user._id };
}
