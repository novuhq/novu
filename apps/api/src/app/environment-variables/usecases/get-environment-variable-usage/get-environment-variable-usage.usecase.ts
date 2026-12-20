import { Injectable, NotFoundException } from '@nestjs/common';
import { InstrumentUsecase, PinoLogger } from '@novu/application-generic';
import {
  ControlValuesRepository,
  EnvironmentVariableRepository,
  NotificationTemplateEntity,
  NotificationTemplateRepository,
} from '@novu/dal';
import {
  EnvironmentVariableWorkflowInfoDto,
  GetEnvironmentVariableUsageResponseDto,
} from '../../dtos/get-environment-variable-usage-response.dto';
import { GetEnvironmentVariableUsageCommand } from './get-environment-variable-usage.command';

@Injectable()
export class GetEnvironmentVariableUsage {
  constructor(
    private environmentVariableRepository: EnvironmentVariableRepository,
    private controlValuesRepository: ControlValuesRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute(command: GetEnvironmentVariableUsageCommand): Promise<GetEnvironmentVariableUsageResponseDto> {
    const variable = await this.environmentVariableRepository.findOne(
      { key: command.variableKey, _organizationId: command.organizationId },
      ['key']
    );

    if (!variable) {
      throw new NotFoundException(`Environment variable with key "${command.variableKey}" not found`);
    }

    const uniqueWorkflowIds = await this.controlValuesRepository.findWorkflowIdsWithStepControlsMatching(
      {
        organizationId: command.organizationId,
        environmentId: command.scopeToEnvironment ? command.environmentId : undefined,
      },
      this.buildEnvVarReferencePattern(variable.key)
    );

    if (uniqueWorkflowIds.length === 0) {
      return { workflows: [] };
    }

    let fetchedWorkflows: Pick<NotificationTemplateEntity, 'name' | 'triggers' | '_environmentId'>[];

    try {
      fetchedWorkflows = await this.notificationTemplateRepository.findNameAndTriggersByIds(
        command.organizationId,
        uniqueWorkflowIds
      );
    } catch (error) {
      this.logger.error({ err: error }, 'Failed to fetch workflows for environment variable usage');

      throw error;
    }

    const workflows: EnvironmentVariableWorkflowInfoDto[] = fetchedWorkflows
      .filter((workflow) => workflow?.triggers?.length > 0)
      .map((workflow) => ({
        name: workflow.name,
        workflowId: workflow.triggers[0].identifier,
      }));

    return { workflows };
  }

  /**
   * Matches both Liquid syntax ({{env.KEY}}) and Maily JSON node attributes ("id": "env.KEY"),
   * so a bare `env.KEY` search covers all control value storage formats without false negatives.
   * Uses token-boundary regex to avoid false positives on similarly prefixed keys (e.g. env.KEY vs env.KEY_EXTRA).
   */
  private buildEnvVarReferencePattern(variableKey: string): string {
    const escaped = `env.${variableKey}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    return `(^|[^\\w$])${escaped}(?![\\w$])`;
  }
}
