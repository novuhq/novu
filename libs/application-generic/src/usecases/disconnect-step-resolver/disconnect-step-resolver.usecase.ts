import { BadRequestException, Injectable } from '@nestjs/common';
import { ControlValuesRepository, MessageTemplateRepository, NotificationTemplateRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, ControlValuesLevelEnum } from '@novu/shared';
import { InstrumentUsecase } from '../../instrumentation';
import { AuditLogService } from '../../services/audit-log/audit-log.service';
import { isStepResolverSupportedType } from '../../utils/digest';
import { stepTypeToControlSchema } from '../../utils/step-type-to-control.mapper';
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

    // Recorded once the step is disconnected, so a cleanup below that fails can't hide it. A step that ran no
    // resolver changed nothing.
    await audit.record(() =>
      step?.stepResolverHash
        ? {
            action: AuditActionEnum.STEP_RESOLVER_DISCONNECTED,
            environmentId: command.user.environmentId,
            resource: {
              type: AuditResourceTypeEnum.STEP_RESOLVER,
              id: command.stepInternalId,
              ...(step.stepId ? { identifier: step.stepId } : {}),
              name: step.name ?? step.stepId ?? command.stepInternalId,
            },
            ...(step.workflow ? { details: { workflow: step.workflow } } : {}),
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
      'name triggers'
    );

    return {
      name: template.name,
      stepId: template.stepId,
      stepResolverHash: template.stepResolverHash,
      workflow: workflow?.triggers?.[0]?.identifier ?? workflow?.name,
    };
  }
}
