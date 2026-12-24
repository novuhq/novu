import { BadRequestException, Injectable } from '@nestjs/common';
import { ControlValuesRepository, MessageTemplateRepository, NotificationTemplateRepository } from '@novu/dal';
import { AuditActionEnum, ControlValuesLevelEnum } from '@novu/shared';
import { InstrumentUsecase } from '../../instrumentation';
import { AuditLogService } from '../../services/audit-log/audit-log.service';
import { isStepResolverSupportedType } from '../../utils/digest';
import { stepTypeToControlSchema } from '../../utils/step-type-to-control.mapper';
import { workflowResource, workflowStepDetail } from '../workflow/workflow-audit';
import { DisconnectStepResolverCommand } from './disconnect-step-resolver.command';

@Injectable()
export class DisconnectStepResolverUsecase {
  constructor(
    private messageTemplateRepository: MessageTemplateRepository,
    private controlValuesRepository: ControlValuesRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private auditLogService: AuditLogService
  ) {}

  @InstrumentUsecase()
  async execute(command: DisconnectStepResolverCommand): Promise<void> {
    if (!isStepResolverSupportedType(command.stepType)) {
      throw new BadRequestException(`Step type '${command.stepType}' does not support step resolvers.`);
    }

    const controlSchemas = stepTypeToControlSchema[command.stepType];
    // The step and its workflow are read only while audit logs are on, to name what was disconnected.
    const audit = await this.auditLogService.forOrganization(command.user.organizationId);
    const step = await audit.read(() => this.findStep(command));

    await this.messageTemplateRepository.update(
      { _id: command.stepInternalId, _environmentId: command.user.environmentId },
      {
        $unset: { stepResolverHash: 1 },
        $set: {
          'controls.schema': controlSchemas?.schema,
          'controls.uiSchema': controlSchemas?.uiSchema,
        },
      }
    );

    // Recorded on the step's workflow once the step is disconnected, so a cleanup below that fails can't hide it. A
    // step that ran no resolver changed nothing, and one in no workflow has nothing to show it on.
    await audit.record(() =>
      step?.stepResolverHash && step.workflow
        ? {
            action: AuditActionEnum.WORKFLOW_STEP_RESOLVER_DISCONNECTED,
            environmentId: command.user.environmentId,
            resource: workflowResource(step.workflow),
            details: {
              stepResolverHash: step.stepResolverHash,
              steps: [workflowStepDetail({ _id: command.stepInternalId, stepId: step.stepId, name: step.name })],
            },
          }
        : undefined
    );

    // Instead of resetting control values to their defaults, we simply remove them.
    // This allows new control values in the correct shape to be generated automatically as users input content.
    await this.controlValuesRepository.deleteMany({
      _environmentId: command.user.environmentId,
      _organizationId: command.user.organizationId,
      _stepId: command.stepInternalId,
      level: ControlValuesLevelEnum.STEP_CONTROLS,
    });
  }

  private async findStep(command: DisconnectStepResolverCommand) {
    const template = await this.messageTemplateRepository.findOne(
      { _id: command.stepInternalId, _environmentId: command.user.environmentId },
      'name stepId stepResolverHash'
    );

    if (!template) {
      return null;
    }

    const workflow = await this.notificationTemplateRepository.findOne(
      {
        _environmentId: command.user.environmentId,
        _organizationId: command.user.organizationId,
        'steps._templateId': command.stepInternalId,
      },
      'name triggers steps._templateId steps.stepId'
    );
    // The workflow holds the step's id: a step the v2 API saves has none on its message.
    const workflowStep = workflow?.steps?.find((candidate) => String(candidate._templateId) === command.stepInternalId);

    return {
      name: template.name,
      stepId: workflowStep?.stepId ?? template.stepId,
      stepResolverHash: template.stepResolverHash,
      workflow,
    };
  }
}
