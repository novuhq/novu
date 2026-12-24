import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogService,
  CreateChange,
  CreateChangeCommand,
  computeWorkflowStatus,
  InvalidateCacheService,
  ResourceValidatorService,
  workflowResource,
  workflowStatusReport,
} from '@novu/application-generic';
import { ChangeRepository, NotificationTemplateEntity, NotificationTemplateRepository } from '@novu/dal';
import { ChangeEntityTypeEnum } from '@novu/shared';

import { ChangeTemplateActiveStatusCommand } from './change-template-active-status.command';

/**
 * @deprecated
 * This usecase is deprecated and will be removed in the future.
 * Please use the ChangeWorkflowActiveStatus usecase instead.
 */
@Injectable()
export class ChangeTemplateActiveStatus {
  constructor(
    private invalidateCache: InvalidateCacheService,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private createChange: CreateChange,
    private changeRepository: ChangeRepository,
    private resourceValidatorService: ResourceValidatorService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: ChangeTemplateActiveStatusCommand): Promise<NotificationTemplateEntity> {
    const foundTemplate = await this.notificationTemplateRepository.findOne({
      _environmentId: command.environmentId,
      _id: command.templateId,
    });

    if (!foundTemplate) {
      throw new NotFoundException(`Template with id ${command.templateId} not found`);
    }

    if (foundTemplate.active === command.active) {
      throw new BadRequestException('You must provide a different status from the current status');
    }

    if (command.active) {
      await this.resourceValidatorService.validateActiveWorkflowLimit(command.environmentId, command.templateId);
    }

    await this.notificationTemplateRepository.update(
      {
        _id: command.templateId,
        _environmentId: command.environmentId,
      },
      {
        $set: {
          active: command.active,
          draft: !command.active,
          status: computeWorkflowStatus(command.active, foundTemplate.steps),
        },
      }
    );

    const item = await this.notificationTemplateRepository.findById(command.templateId, command.environmentId);
    if (!item) throw new NotFoundException(`Notification template ${command.templateId} is not found`);

    // Recorded once the status is saved, so the change bookkeeping below can't hide it by failing.
    await this.auditLogService.record(command.organizationId, () =>
      workflowStatusReport(command.environmentId, workflowResource(item), foundTemplate.active, item.active)
    );

    const parentChangeId: string = await this.changeRepository.getChangeId(
      command.environmentId,
      ChangeEntityTypeEnum.NOTIFICATION_TEMPLATE,
      command.templateId
    );

    await this.createChange.execute(
      CreateChangeCommand.create({
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        userId: command.userId,
        type: ChangeEntityTypeEnum.NOTIFICATION_TEMPLATE,
        item,
        changeId: parentChangeId,
      })
    );

    return item;
  }
}
